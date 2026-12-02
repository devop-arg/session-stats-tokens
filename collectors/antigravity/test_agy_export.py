#!/usr/bin/env python3
"""Tests de agy_export.py y agy_collect.py (solo unittest + stdlib)."""
import gzip
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import agy_collect  # noqa: E402
import agy_export  # noqa: E402

EXPORT = os.path.join(HERE, "agy_export.py")
COLLECT = os.path.join(HERE, "agy_collect.py")

UUID = "11111111-2222-3333-4444-555555555555"
MODEL = "gemini-4-neon"


# --- codificador protobuf minimo -------------------------------------------

def _varint(n):
    out = bytearray()
    while True:
        b = n & 0x7f
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def _key(field, wt):
    return _varint((field << 3) | wt)


def f_varint(field, value):
    return _key(field, 0) + _varint(value)


def f_bytes(field, data):
    if not isinstance(data, bytes):
        data = data.encode("utf-8")
    return _key(field, 2) + _varint(len(data)) + data


def usage_bytes(fields):
    """fields: lista de (numero, valor)."""
    return b"".join(f_varint(f, v) for f, v in fields)


def kv_entry(key, value):
    return f_bytes(1, key) + f_bytes(2, value)


def row(model=MODEL, usage=None, pairs=None):
    """Arma una fila de gen_metadata.data."""
    usage = usage if usage is not None else [(2, 1), (3, 2)]
    inner = f_bytes(19, model) + f_bytes(4, usage_bytes(usage))
    for k, v in (pairs or []):
        inner += f_bytes(20, kv_entry(k, v))
    return f_bytes(1, inner)


def step_metadata(ts):
    return f_bytes(1, f_varint(1, ts))


# --- helpers de bases sinteticas -------------------------------------------

def make_db(path, rows, steps=None, wal=False, conn=None):
    """Crea una base con gen_metadata/steps. Devuelve la conexion si wal."""
    own = conn is None
    conn = sqlite3.connect(path) if own else conn
    if wal:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA wal_autocheckpoint=0")
    conn.execute("CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB)")
    conn.execute("CREATE TABLE steps (idx INTEGER PRIMARY KEY, metadata BLOB)")
    for i, data in enumerate(rows):
        conn.execute("INSERT INTO gen_metadata (idx, data) VALUES (?, ?)",
                     (i, data))
    for i, ts in enumerate(steps or []):
        conn.execute("INSERT INTO steps (idx, metadata) VALUES (?, ?)",
                     (i, step_metadata(ts)))
    conn.commit()
    if wal:
        return conn
    if own:
        conn.close()


def make_conversation(root, conv_uuid=UUID, rows=None, steps=None, wal=False):
    conv_dir = os.path.join(root, "conversations")
    os.makedirs(conv_dir, exist_ok=True)
    path = os.path.join(conv_dir, conv_uuid + ".db")
    conn = make_db(path, rows if rows is not None else [row(
        usage=[(2, 100), (3, 50)], pairs=[("request_id", "t-1")])],
        steps if steps is not None else [1600000000], wal=wal)
    return path, conn


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="agy-test-")
        self.root = os.path.join(self.tmp, "root")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def export(self):
        return agy_export.build_export(self.root, "testhost")

    def session(self, out, conv_uuid=UUID):
        for s in out["sessions"]:
            if s["id"] == "antigravity_" + conv_uuid:
                return s
        self.fail("no se encontro la sesion %s en %r" % (conv_uuid, out))


class ExportTests(Base):
    def test_01_dedup_por_request_id_fuera_de_orden(self):
        rows = [
            row(usage=[(2, 10), (3, 5), (9, 2), (5, 3)],
                pairs=[("trajectory_id", "t1"), ("request_id", "t1-1"),
                       ("otro", "x")]),
            # duplicado del mismo request_id (no debe sumar)
            row(usage=[(2, 999), (3, 999), (9, 999), (5, 999)],
                pairs=[("trajectory_id", "t1"), ("request_id", "t1-1")]),
            row(usage=[(2, 7), (3, 1)],
                pairs=[("request_id", "t1-2")]),
        ]
        make_conversation(self.root, rows=rows)
        s = self.session(self.export())
        m = s["by_model"][MODEL]
        self.assertEqual(s["requests"], 2)
        self.assertEqual(m["requests"], 2)
        self.assertEqual(m["input"], 17)
        self.assertEqual(m["output"], 6)
        self.assertEqual(m["reasoning"], 2)
        self.assertEqual(m["cache"], 3)
        self.assertEqual(m["cache_read"], 3)

    def test_02_semantica_de_tokens(self):
        rows = [row(usage=[(1, 1), (2, 100), (3, 50), (5, 20), (6, 1),
                           (9, 30), (10, 20)],
                    pairs=[("request_id", "t-1")])]
        make_conversation(self.root, rows=rows)
        m = self.session(self.export())["by_model"][MODEL]
        self.assertEqual(m["input"], 100)
        self.assertEqual(m["output"], 50)      # no 50 + 30
        self.assertEqual(m["reasoning"], 30)
        self.assertEqual(m["cache"], 20)
        self.assertEqual(m["cache_read"], 20)
        self.assertEqual(m["cache_write"], 0)
        self.assertEqual(m["requests"], 1)

    def test_03_fila_basura_no_aborta(self):
        rows = [
            row(usage=[(2, 5), (3, 2)], pairs=[("request_id", "t-1")]),
            b"\xff\xff\xff",
            b"\x0a\x40abc",  # longitud declarada mayor que los datos
            row(usage=[(2, 6), (3, 3)], pairs=[("request_id", "t-2")]),
        ]
        make_conversation(self.root, rows=rows)
        out = self.export()
        m = self.session(out)["by_model"][MODEL]
        self.assertEqual(m["requests"], 2)
        self.assertEqual(m["input"], 11)
        self.assertEqual(m["output"], 5)
        self.assertTrue(any("no decodificables" in w for w in out["warnings"]),
                        out["warnings"])

    def test_04_timestamp_minimo_de_steps(self):
        rows = [row(usage=[(2, 1), (3, 1)], pairs=[("request_id", "t-1")])]
        steps = [1700000000, 1600000000, 1690000000, 1000, 5000000000]
        make_conversation(self.root, rows=rows, steps=steps)
        self.assertEqual(self.session(self.export())["timestamp"], 1600000000)

    def test_05_no_deja_archivos_en_el_directorio(self):
        path, _ = make_conversation(self.root)
        conv_dir = os.path.dirname(path)

        def snapshot():
            return sorted(
                (n, os.stat(os.path.join(conv_dir, n)).st_size)
                for n in os.listdir(conv_dir))

        before = snapshot()
        self.export()
        after = snapshot()
        self.assertEqual(before, after)
        self.assertFalse(os.path.exists(path + "-wal"))
        self.assertFalse(os.path.exists(path + "-shm"))

    def test_06_root_inexistente(self):
        missing = os.path.join(self.tmp, "no-existe")
        proc = subprocess.run(
            [sys.executable, EXPORT, "--root", missing, "--host", "h"],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        out = json.loads(proc.stdout.decode())
        self.assertEqual(out["sessions"], [])
        self.assertTrue(any("no existe" in w for w in out["warnings"]))
        self.assertIn(b"agy_export: ", proc.stderr)

    def test_07_datos_solo_en_el_wal(self):
        path, conn = make_conversation(self.root, wal=True)
        try:
            self.assertTrue(os.path.exists(path + "-wal"))
            self.assertGreater(os.path.getsize(path + "-wal"), 0)
            m = self.session(self.export())["by_model"][MODEL]
            self.assertEqual(m["requests"], 1)
            self.assertEqual(m["input"], 100)
        finally:
            conn.close()


class CollectTests(Base):
    def _run(self, cfg, incoming, state, extra=None):
        cmd = [sys.executable, COLLECT,
               "--config", cfg,
               "--hosts", "local",
               "--incoming", incoming,
               "--state", state] + list(extra or [])
        proc = subprocess.run(cmd, stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE)
        self.assertEqual(proc.returncode, 0, proc.stderr.decode())
        return proc.stdout.decode()

    def test_08_colector_filtra_por_mtime(self):
        db, _ = make_conversation(self.root, conv_uuid=UUID)
        cfg = os.path.join(self.tmp, "hosts")
        with open(cfg, "w", encoding="utf-8") as f:
            f.write("# hosts\nlocal %s\n" % self.root)
        incoming = os.path.join(self.tmp, "incoming")
        state = os.path.join(self.tmp, "state.json")
        os.makedirs(incoming)

        out1 = self._run(cfg, incoming, state)
        files1 = sorted(os.listdir(incoming))
        self.assertEqual(len(files1), 1, out1)
        self.assertTrue(files1[0].startswith("session-delta-agy-"))
        self.assertTrue(files1[0].endswith(".json.gz"))
        with gzip.open(os.path.join(incoming, files1[0]), "rt") as f:
            payload = json.load(f)
        self.assertEqual(payload["sessions"][0]["id"], "antigravity_" + UUID)
        self.assertNotIn("mtime_key", payload["sessions"][0])
        self.assertIn("con cambios", out1)

        out2 = self._run(cfg, incoming, state)
        self.assertEqual(sorted(os.listdir(incoming)), files1, out2)
        self.assertIn("sin cambios", out2)

        future = time.time() + 10
        os.utime(db, (future, future))
        time.sleep(1.1)  # evitar colision de nombre (resolucion de segundos)
        out3 = self._run(cfg, incoming, state)
        files3 = sorted(os.listdir(incoming))
        self.assertEqual(len(files3), 2, out3)
        self.assertIn("con cambios", out3)
        with open(state, "r", encoding="utf-8") as f:
            st = json.load(f)
        self.assertEqual(st["antigravity_" + UUID]["mtime_key"],
                         os.stat(db).st_mtime_ns)


if __name__ == "__main__":
    unittest.main()
