#!/usr/bin/env python3
"""Exporta el uso de tokens de Antigravity CLI a JSON por stdout.

Lee `~/.gemini/antigravity-cli/conversations/*.db`, copia cada base (junto con
su `-wal` si existe) a un directorio temporal y decodifica a mano el protobuf
de `gen_metadata.data`. Nunca abre la base original.

Funciona tanto desde archivo como por stdin:

    ssh host python3 - --host host < agy_export.py

Solo biblioteca estandar; compatible con Python 3.8.
"""
import argparse
import datetime
import glob
import json
import os
import shutil
import socket
import sqlite3
import sys
import tempfile

EXPORTER = "agy_export/1"
DEFAULT_ROOT = "~/.gemini/antigravity-cli"

# Campos del mensaje de uso que son tokens (o constantes) conocidos.
KNOWN_USAGE_FIELDS = (1, 2, 3, 4, 5, 6, 9, 10)
# Rango valido para timestamps de steps (epoch en segundos).
TS_MIN = 1577836800   # 2020-01-01
TS_MAX = 4102444800   # 2100-01-01


class DecodeError(Exception):
    pass


def varint(b, i):
    r = s = 0
    while True:
        c = b[i]
        i += 1
        r |= (c & 0x7f) << s
        s += 7
        if not c & 0x80:
            return r, i


def parse(b):
    """Devuelve lista de (field, wiretype, value) o None si no es protobuf valido."""
    out, i = [], 0
    try:
        while i < len(b):
            key, i = varint(b, i)
            f, wt = key >> 3, key & 7
            if f == 0:
                return None
            if wt == 0:
                v, i = varint(b, i)
            elif wt == 1:
                v = b[i:i + 8]
                i += 8
                if len(v) != 8:
                    return None
            elif wt == 2:
                n, i = varint(b, i)
                v = b[i:i + n]
                i += n
                if len(v) != n:
                    return None
            elif wt == 5:
                v = b[i:i + 4]
                i += 4
                if len(v) != 4:
                    return None
            else:
                return None
            out.append((f, wt, v))
    except (IndexError, ValueError):
        return None
    return out


def get(msg, f):
    return [v for (ff, wt, v) in msg if ff == f]


def _decode_text(b):
    return b.decode("utf-8", "replace")


def _kv_pairs(inner, warnings, conv_id):
    """Extrae los pares clave/valor del campo 20 (el orden varia)."""
    kv = {}
    for entry in get(inner, 20):
        pe = parse(entry)
        if not pe:
            warnings.append("%s: entrada de campo 20 no decodificable" % conv_id)
            continue
        keys = get(pe, 1)
        vals = get(pe, 2)
        if not keys or not vals:
            continue
        k, v = keys[0], vals[0]
        if isinstance(k, bytes) and isinstance(v, bytes):
            kv[_decode_text(k)] = _decode_text(v)
    return kv


def _steps_timestamp(conn):
    """Minimo epoch de steps.metadata (campo 1 -> campo 1)."""
    try:
        rows = conn.execute(
            "SELECT metadata FROM steps WHERE metadata IS NOT NULL")
    except sqlite3.Error:
        return None
    ts = []
    for (meta,) in rows:
        mm = parse(meta)
        if not mm:
            continue
        inner = get(mm, 1)
        if not inner:
            continue
        x = parse(inner[0])
        if not x:
            continue
        vals = get(x, 1)
        if vals and isinstance(vals[0], int) and TS_MIN <= vals[0] < TS_MAX:
            ts.append(vals[0])
    return min(ts) if ts else None


def export_conversation(path, warnings, unknown_usage_fields):
    """Exporta una conversacion. Devuelve dict de sesion o None."""
    uuid = os.path.basename(path)
    if uuid.endswith(".db"):
        uuid = uuid[:-3]
    conv_id = "antigravity_" + uuid

    try:
        st = os.stat(path)
        mtime_ns = st.st_mtime_ns
        wal = path + "-wal"
        if os.path.exists(wal):
            wal_stat = os.stat(wal)
            if wal_stat.st_mtime_ns > mtime_ns:
                mtime_ns = wal_stat.st_mtime_ns
        mtime_key = int(mtime_ns)
    except OSError as e:
        warnings.append("%s: no se pudo leer stat: %s" % (conv_id, e))
        return None

    tmpdir = tempfile.mkdtemp(prefix="agy-export-")
    try:
        copy_db = os.path.join(tmpdir, uuid + ".db")
        try:
            shutil.copyfile(path, copy_db)
            if os.path.exists(wal) and os.path.getsize(wal) > 0:
                shutil.copyfile(wal, copy_db + "-wal")
        except OSError as e:
            warnings.append("%s: no se pudo copiar: %s" % (conv_id, e))
            return None

        conn = sqlite3.connect(copy_db)
        try:
            try:
                rows = conn.execute(
                    "SELECT idx, data FROM gen_metadata ORDER BY idx").fetchall()
            except sqlite3.Error as e:
                warnings.append("%s: sin gen_metadata o error sqlite: %s"
                                % (conv_id, e))
                return None
            timestamp = _steps_timestamp(conn)
        except sqlite3.Error as e:
            warnings.append("%s: error sqlite: %s" % (conv_id, e))
            return None
        finally:
            conn.close()
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)

    if timestamp is None:
        timestamp = int(st.st_mtime)

    seen = set()
    bad = 0
    no_rid = 0
    dup = 0
    cache_write = 0
    output_lt_reasoning = 0
    by_model = {}

    for _idx, data in rows:
        msg = parse(data) if data is not None else None
        inner_b = get(msg, 1) if msg else []
        if not inner_b:
            bad += 1
            continue
        inner = parse(inner_b[0])
        if inner is None:
            bad += 1
            continue
        usage_b = get(inner, 4)
        if not usage_b:
            bad += 1
            continue
        usage = parse(usage_b[0])
        if usage is None:
            bad += 1
            continue

        u = {}
        for f, wt, val in usage:
            if wt == 0:
                u[f] = u.get(f, 0) + val
        for f in u:
            if f not in KNOWN_USAGE_FIELDS:
                if f not in unknown_usage_fields:
                    unknown_usage_fields.add(f)
                    warnings.append(
                        "%s: campo desconocido %d en el mensaje de uso "
                        "(cambio de esquema)" % (conv_id, f))

        kv = _kv_pairs(inner, warnings, conv_id)
        rid = kv.get("request_id")
        if rid:
            if rid in seen:
                dup += 1
                continue
            seen.add(rid)
        else:
            no_rid += 1

        models = get(inner, 19)
        if models and isinstance(models[0], bytes):
            model = _decode_text(models[0])
        else:
            model = "?"

        inp = u.get(2, 0)
        out = u.get(3, 0)
        cache = u.get(5, 0)
        reasoning = u.get(9, 0)
        cw = u.get(4, 0)
        if cw:
            cache_write += cw
        if out < reasoning:
            output_lt_reasoning += 1

        m = by_model.get(model)
        if m is None:
            m = by_model[model] = dict(requests=0, input=0, output=0, cache=0,
                                       cache_read=0, cache_write=0,
                                       reasoning=0)
        m["requests"] += 1
        m["input"] += inp
        m["output"] += out
        m["cache"] += cache
        m["cache_read"] += cache
        m["reasoning"] += reasoning

    if dup:
        warnings.append("%s: %d filas duplicadas por request_id" % (conv_id, dup))
    if bad:
        warnings.append("%s: %d filas no decodificables" % (conv_id, bad))
    if no_rid:
        warnings.append("%s: %d filas sin request_id (contadas sin dedupe)"
                        % (conv_id, no_rid))
    if cache_write:
        warnings.append("%s: campo 4 (cache_write) presente, suma %d; "
                        "revisar esquema" % (conv_id, cache_write))
    if output_lt_reasoning:
        warnings.append("%s: %d filas con output < reasoning"
                        % (conv_id, output_lt_reasoning))

    total = sum(m["requests"] for m in by_model.values())
    if not total:
        return None
    return {
        "id": conv_id,
        "source": "antigravity",
        "timestamp": int(timestamp),
        "requests": total,
        "mtime_key": mtime_key,
        "by_model": by_model,
    }


def build_export(root, host):
    warnings = []
    root = os.path.expanduser(root)
    if not os.path.isdir(root):
        warnings.append("no existe %s" % root)
        return {"host": host,
                "generated_at": datetime.datetime.now().strftime(
                    "%Y-%m-%dT%H:%M:%S"),
                "exporter": EXPORTER,
                "sessions": [],
                "warnings": warnings}

    conv_dir = os.path.join(root, "conversations")
    paths = sorted(glob.glob(os.path.join(conv_dir, "*.db")))
    sessions = []
    unknown_usage_fields = set()
    for path in paths:
        try:
            s = export_conversation(path, warnings, unknown_usage_fields)
        except Exception as e:  # una conversacion no aborta el resto
            uuid = os.path.basename(path)
            warnings.append("%s: error inesperado: %s" % (uuid, e))
            continue
        if s is not None:
            sessions.append(s)

    return {"host": host,
            "generated_at": datetime.datetime.now().strftime(
                "%Y-%m-%dT%H:%M:%S"),
            "exporter": EXPORTER,
            "sessions": sessions,
            "warnings": warnings}


def main(argv=None):
    ap = argparse.ArgumentParser(
        description="Exporta uso de tokens de Antigravity CLI a JSON.")
    ap.add_argument("--root", default=DEFAULT_ROOT,
                    help="carpeta raiz de antigravity-cli (default: %(default)s)")
    ap.add_argument("--host", default=None,
                    help="etiqueta de host (default: hostname corto)")
    ap.add_argument("--pretty", action="store_true", help="JSON indentado")
    args = ap.parse_args(argv)

    host = args.host or socket.gethostname().split(".")[0]
    try:
        out = build_export(args.root, host)
    except Exception as e:
        sys.stderr.write("agy_export: error: %s\n" % e)
        return 2

    for w in out["warnings"]:
        sys.stderr.write("agy_export: %s\n" % w)
    if args.pretty:
        sys.stdout.write(json.dumps(out, indent=2, ensure_ascii=False) + "\n")
    else:
        sys.stdout.write(json.dumps(out, ensure_ascii=False) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
