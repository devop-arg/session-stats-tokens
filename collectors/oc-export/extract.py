#!/usr/bin/env python3
"""Exporta el consumo de OpenCode local (dev0p) a un delta JSON para capw.

No calcula costos: solo tokens por modelo. capw aplica su tabla de precios.
Solo exporta sesiones creadas en dev0p (no presentes en la opencode.db de capw).

Versionado en session-stats (collectors/oc-export/); se instala en el host con
deploy.sh, que copia también la lib desde la raíz del repo. Ver README.md.
"""
import argparse
import datetime
import json
import os
import sys
from importlib.machinery import SourceFileLoader
from pathlib import Path

LIB = Path(__file__).resolve().parent / "lib"
sys.path.insert(0, str(LIB))

ss = SourceFileLoader("sscli", str(LIB / "session-stats")).load_module()

if not hasattr(ss, "_build_session_entry"):  # contrato con el repo de capw
    sys.exit("extract: falta _build_session_entry en la lib")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--capw-ids", required=True, help="IDs de session_v2 de la opencode.db de capw")
    ap.add_argument("--capw-zcode-ids", default="", help="session_id de zcode ya presentes en capw")
    ap.add_argument("--state", required=True)
    ap.add_argument("--state-out", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    with open(args.capw_ids) as f:
        capw_ids = {line.strip() for line in f if line.strip()}
    capw_zcode_ids = set()
    if args.capw_zcode_ids and os.path.exists(args.capw_zcode_ids):
        with open(args.capw_zcode_ids) as f:
            capw_zcode_ids = {line.strip() for line in f if line.strip()}
    state = {}
    if os.path.exists(args.state):
        with open(args.state) as f:
            state = json.load(f)

    sessions = ss.get_opencode_sessions()
    active = sessions[0]["id"] if sessions else None

    exported = []
    new_state = dict(state)

    for sess in sessions:
        sid = sess.get("id")
        if not sid or sess.get("source") != "sqlite":
            continue

        # Nunca exportar una sesión que exista en la opencode.db de capw.
        if sid not in state and sid in capw_ids:
            continue

        tu = int(sess.get("time_updated") or 0)
        prev = state.get(sid)
        if prev is not None and tu <= prev and sid != active:
            continue

        if not ss.has_real_usage_sqlite(sid, ss.OPENCODE_DB_PATH):
            continue

        stats = ss.get_session_stats_sqlite(sid, ss.OPENCODE_DB_PATH)
        by_model = {}
        for model, d in (stats.get("by_model") or {}).items():
            if any(d.get(k, 0) for k in ("input", "output", "cache", "cache_read", "cache_write", "reasoning")):
                by_model[model] = {
                    "requests": int(d.get("requests", 0)),
                    "input": int(d.get("input", 0)),
                    "output": int(d.get("output", 0)),
                    "cache": int(d.get("cache", 0)),
                    "cache_read": int(d.get("cache_read", 0)),
                    "cache_write": int(d.get("cache_write", 0)),
                    "reasoning": int(d.get("reasoning", 0)),
                }
        if not by_model:
            continue

        exported.append({
            "id": sid,
            "source": "opencode",
            "timestamp": tu // 1000,
            "requests": sum(m["requests"] for m in by_model.values()),
            "by_model": by_model,
        })
        new_state[sid] = tu

    # --- ZCode (DB interna: sobrevive a compactación/borrado de rollouts) ---
    for sid_raw, last_ms in ss.get_zcode_sqlite_sessions():
        full = "zcode_" + str(sid_raw)
        if full not in state and str(sid_raw) in capw_zcode_ids:
            continue
        prev = state.get(full)
        if prev is not None and int(last_ms) <= int(prev):
            continue

        zstats = ss.get_zcode_sqlite_session_stats(sid_raw)
        by_model = {}
        for model, d in (zstats.get("by_model") or {}).items():
            if any(d.get(k, 0) for k in ("input", "output", "cache", "cache_read", "cache_write")):
                by_model[model] = {
                    "requests": int(d.get("requests", 0)),
                    "input": int(d.get("input", 0)),
                    "output": int(d.get("output", 0)),
                    "cache": int(d.get("cache", 0)),
                    "cache_read": int(d.get("cache_read", 0)),
                    "cache_write": int(d.get("cache_write", 0)),
                    "reasoning": 0,
                }
        if not by_model:
            continue

        try:
            ts = int(datetime.datetime.fromisoformat(
                str(zstats.get("date", "")).replace("Z", "+00:00")
            ).timestamp())
        except Exception:
            ts = int(last_ms) // 1000

        exported.append({
            "id": full,
            "source": "zcode",
            "timestamp": ts,
            "requests": sum(m["requests"] for m in by_model.values()),
            "by_model": by_model,
        })
        new_state[full] = int(last_ms)

    payload = {
        "host": "dev0p",
        "generated_at": datetime.datetime.now().isoformat(),
        "sessions": exported,
    }
    with open(args.out, "w") as f:
        json.dump(payload, f)
    with open(args.state_out, "w") as f:
        json.dump(new_state, f, indent=0, sort_keys=True)

    print(f"exported={len(exported)} candidates={len(sessions)} capw_ids={len(capw_ids)}")


if __name__ == "__main__":
    main()
