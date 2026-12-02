#!/usr/bin/env python3
"""Ingesta deltas remotos en la DB canónica de session-stats (capw).

Orígenes: exportador de OpenCode/ZCode (push desde devop, host `dev0p`; devop se
va a reemplazar por otro server: ver session-stats/AGENTS.md, «Dependencias de
devop») y el colector de Antigravity
(session-stats/collectors/antigravity/agy_collect.py), que puede traer datos de
cualquier host.

- Calcula costos con la tabla de precios de capw (_build_session_entry).
- Upsert vía save_session (MAX en tokens/costo: nunca retrocede).
- Backup diario + backup cuando el delta trae IDs nuevos.
- Si la DB está lockeada, deja el archivo para el próximo ciclo.

Versionado en session-stats (merge_central/ingest.py); el cron lo corre por el
symlink /home/capw/scripts/merge_central/ingest.py, donde también queda ingest.log.
"""
import datetime
import glob
import gzip
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
from importlib.machinery import SourceFileLoader
from pathlib import Path

REPO = Path("/home/capw/scripts/session-stats")
DB = REPO / "session_history.db"
INCOMING = Path("/home/capw/incoming")
PROCESSED = INCOMING / "processed"
FAILED = INCOMING / "failed"
BACKUP_DIR = Path("/home/capw/backups/merge")
HOST_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
SOURCE_PREFIX = {"opencode": "ses_", "zcode": "zcode_", "antigravity": "antigravity_"}

sys.path.insert(0, str(REPO))
ss = SourceFileLoader("sscli", str(REPO / "session-stats")).load_module()
if not hasattr(ss, "_build_session_entry"):
    sys.exit("ingest: el repo de session-stats cambió la firma de _build_session_entry")


def log(msg):
    print(f"[{datetime.datetime.now():%Y-%m-%d %H:%M:%S}] {msg}", flush=True)


def _ids_existentes(ids):
    if not ids:
        return set()
    q = ",".join("?" * len(ids))
    conn = sqlite3.connect(str(DB), timeout=30)
    try:
        rows = conn.execute(f"SELECT id FROM sessions WHERE id IN ({q})", tuple(ids)).fetchall()
    finally:
        conn.close()
    return {r[0] for r in rows}


def backup(ids):
    nuevos = [i for i in ids if i not in _ids_existentes(ids)]
    if not nuevos:
        return 0
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    subprocess.run(["sqlite3", str(DB), ".timeout 30000",
                    f".backup {BACKUP_DIR}/pre-{stamp}.db"], check=True)
    daily = BACKUP_DIR / f"daily-{datetime.datetime.now():%Y%m%d}.db"
    if not daily.exists():
        subprocess.run(["sqlite3", str(DB), ".timeout 30000", f".backup {daily}"], check=True)
    return len(nuevos)


def ingest(path):
    with gzip.open(path, "rt") as f:
        data = json.load(f)
    host = data.get("host")
    if not isinstance(host, str) or not HOST_RE.match(host):
        raise ValueError(f"host inválido: {host!r}")

    sessions = data.get("sessions") or []
    if not isinstance(sessions, list) or not sessions:
        raise ValueError("delta sin sesiones")

    for s in sessions:
        src = s.get("source", "opencode")
        if src not in SOURCE_PREFIX:
            raise ValueError(f"source inválido: {src!r}")
        prefix = SOURCE_PREFIX[src]
        if not str(s.get("id", "")).startswith(prefix):
            raise ValueError(f"id inválido para {src}: {s.get('id')!r}")
        if not isinstance(s.get("timestamp"), int):
            raise ValueError(f"timestamp inválido en {s['id']}")
        if not s.get("by_model"):
            raise ValueError(f"sin by_model en {s['id']}")

    n_new = backup([s["id"] for s in sessions])

    written = 0
    for s in sessions:
        src = s.get("source", "opencode")
        entry = ss._build_session_entry(s["by_model"], s["timestamp"], source=src)
        if not entry:
            continue
        by_model = entry["by_model"]
        cache_tokens = sum(m.get("cache", 0) for m in by_model.values())
        reasoning = sum(m.get("reasoning", 0) for m in by_model.values())
        ss.save_session(
            s["id"], src, entry["date"], s["timestamp"],
            entry["requests"], entry["input"], entry["output"],
            cache_tokens, reasoning, entry["cost"], by_model, str(DB),
        )
        written += 1
    return written, n_new


def main():
    PROCESSED.mkdir(parents=True, exist_ok=True)
    FAILED.mkdir(parents=True, exist_ok=True)
    for path in sorted(glob.glob(str(INCOMING / "*.json.gz"))):
        name = Path(path).name
        try:
            written, n_new = ingest(path)
            shutil.move(path, PROCESSED / name)
            log(f"ok {name}: {written} sesiones ({n_new} nuevas)")
        except sqlite3.OperationalError as e:
            if "locked" in str(e).lower() or "busy" in str(e).lower():
                log(f"lock {name}: queda para el próximo ciclo ({e})")
                continue
            shutil.move(path, FAILED / name)
            log(f"fail {name}: {e}")
        except Exception as e:
            shutil.move(path, FAILED / name)
            log(f"fail {name}: {e}")


if __name__ == "__main__":
    main()
