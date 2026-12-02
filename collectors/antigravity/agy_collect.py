#!/usr/bin/env python3
"""Colector central de uso de Antigravity CLI.

Ejecuta `agy_export.py` en una lista de hosts (local o por SSH), filtra las
conversaciones cuyo `mtime_key` cambio respecto del estado guardado y deja un
delta `.json.gz` atomico en la bandeja de entrada de session-stats.

Solo biblioteca estandar; compatible con Python 3.8.
"""
import argparse
import datetime
import gzip
import json
import os
import socket
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
EXPORT_SCRIPT = os.path.join(HERE, "agy_export.py")

DEFAULT_CONFIG = "~/.config/session-stats/antigravity-hosts"
DEFAULT_INCOMING = "~/incoming"
DEFAULT_STATE = "~/.local/state/session-stats/antigravity-state.json"


def log(msg):
    print("[%s] %s" % (datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                       msg), flush=True)


def short_hostname():
    return socket.gethostname().split(".")[0]


def parse_config(path):
    """Devuelve (lista de alias, dict alias -> root)."""
    path = os.path.expanduser(path)
    aliases, roots = [], {}
    if not os.path.exists(path):
        return ["local"], roots
    try:
        with open(path, "r", encoding="utf-8") as f:
            for raw in f:
                line = raw.split("#", 1)[0].strip()
                if not line:
                    continue
                parts = line.split()
                alias = parts[0]
                root = parts[1] if len(parts) > 1 else None
                aliases.append(alias)
                if root:
                    roots[alias] = root
    except OSError as e:
        log("agy: no se pudo leer config %s: %s" % (path, e))
        return ["local"], {}
    return aliases, roots


def load_state(path):
    path = os.path.expanduser(path)
    if not os.path.exists(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError) as e:
        log("agy: estado ilegible %s (%s); se ignora" % (path, e))
        return {}
    if not isinstance(data, dict):
        return {}
    return data


def save_state(path, state):
    path = os.path.expanduser(path)
    parent = os.path.dirname(path) or "."
    os.makedirs(parent, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".antigravity-state-", dir=parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(state, f, indent=2, sort_keys=True)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def run_export(alias, root, timeout):
    """Ejecuta el exportador. Devuelve (label, dict) o lanza RuntimeError."""
    if alias == "local":
        label = short_hostname()
        cmd = [sys.executable, EXPORT_SCRIPT, "--host", label]
        if root:
            cmd += ["--root", os.path.expanduser(root)]
        kwargs = {}
    else:
        label = alias
        cmd = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15",
               alias, "python3", "-", "--host", alias]
        if root:
            cmd += ["--root", root]
        with open(EXPORT_SCRIPT, "rb") as f:
            body = f.read()
        kwargs = {"input": body}

    try:
        proc = subprocess.run(cmd, stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE, timeout=timeout,
                              **kwargs)
    except subprocess.TimeoutExpired:
        raise RuntimeError("timeout tras %ss" % timeout)
    except OSError as e:
        raise RuntimeError("no se pudo ejecutar: %s" % e)

    if proc.returncode != 0:
        err = proc.stderr.decode("utf-8", "replace").strip()
        if len(err) > 500:
            err = "..." + err[-500:]
        raise RuntimeError("codigo %d%s" % (proc.returncode,
                                            (": " + err) if err else ""))
    try:
        data = json.loads(proc.stdout.decode("utf-8"))
    except ValueError as e:
        raise RuntimeError("JSON invalido: %s" % e)
    if not isinstance(data, dict) or not isinstance(data.get("sessions"), list):
        raise RuntimeError("JSON sin lista 'sessions'")
    return label, data


def write_delta(incoming, label, generated_at, sessions):
    """Escribe el delta atomico. Devuelve el nombre del archivo."""
    incoming = os.path.expanduser(incoming)
    os.makedirs(incoming, exist_ok=True)
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    name = "session-delta-agy-%s-%s.json.gz" % (label, stamp)
    payload = {"host": label,
               "generated_at": generated_at,
               "sessions": sessions}
    part = os.path.join(incoming, "." + name + ".part")
    final = os.path.join(incoming, name)
    try:
        with gzip.open(part, "wt", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False)
        os.replace(part, final)
    except Exception:
        try:
            os.unlink(part)
        except OSError:
            pass
        raise
    return name


def main(argv=None):
    ap = argparse.ArgumentParser(
        description="Colector de uso de Antigravity CLI para session-stats.")
    ap.add_argument("--config", default=DEFAULT_CONFIG,
                    help="archivo de hosts (default: %(default)s)")
    ap.add_argument("--hosts", default=None,
                    help="lista de alias separada por comas (reemplaza la config)")
    ap.add_argument("--incoming", default=DEFAULT_INCOMING,
                    help="bandeja de entrada (default: %(default)s)")
    ap.add_argument("--state", default=DEFAULT_STATE,
                    help="archivo de estado (default: %(default)s)")
    ap.add_argument("--all", action="store_true",
                    help="ignora el estado y exporta todo (backfill)")
    ap.add_argument("--dry-run", action="store_true",
                    help="no escribe bandeja ni estado")
    ap.add_argument("--timeout", type=float, default=120,
                    help="timeout por host en segundos (default: %(default)s)")
    args = ap.parse_args(argv)

    config_aliases, roots = parse_config(args.config)
    if args.hosts is not None:
        aliases = [a.strip() for a in args.hosts.split(",") if a.strip()]
    else:
        aliases = config_aliases

    state = load_state(args.state)
    new_state = dict(state)

    for alias in aliases:
        root = roots.get(alias)
        try:
            label, data = run_export(alias, root, args.timeout)
        except RuntimeError as e:
            log("agy %s: error: %s" % (alias, e))
            continue

        for w in data.get("warnings") or []:
            log("agy %s: aviso: %s" % (label, w))

        sessions = data.get("sessions") or []
        selected = []
        for s in sessions:
            sid = s.get("id")
            if not sid or "mtime_key" not in s:
                continue
            prev = state.get(sid) or {}
            if args.all or prev.get("mtime_key") != s["mtime_key"]:
                selected.append(s)

        if not selected:
            log("agy %s: %d conversaciones, sin cambios"
                % (label, len(sessions)))
            continue

        clean = []
        for s in selected:
            c = dict(s)
            c.pop("mtime_key", None)
            clean.append(c)

        suffix = ""
        if args.dry_run:
            stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
            target = "session-delta-agy-%s-%s.json.gz" % (label, stamp)
            suffix = target + " (dry-run: no se escribe)"
        else:
            try:
                target = write_delta(args.incoming, label,
                                     data.get("generated_at") or
                                     datetime.datetime.now().strftime(
                                         "%Y-%m-%dT%H:%M:%S"),
                                     clean)
                suffix = target
            except (OSError, ValueError) as e:
                log("agy %s: error al escribir delta: %s" % (label, e))
                continue

        log("agy %s: %d conversaciones, %d con cambios -> %s"
            % (label, len(sessions), len(selected), suffix))

        if args.dry_run:
            continue

        for s in sessions:
            sid = s.get("id")
            if sid:
                new_state[sid] = {"host": label,
                                  "mtime_key": s.get("mtime_key")}
        try:
            save_state(args.state, new_state)
            state = new_state
        except OSError as e:
            log("agy %s: error al guardar estado: %s" % (label, e))

    return 0


if __name__ == "__main__":
    sys.exit(main())
