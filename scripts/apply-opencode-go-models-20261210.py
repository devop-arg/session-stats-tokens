#!/usr/bin/env python3
"""Modelos nuevos del catálogo OpenCode Go (2026-12-10) no cargados en session-stats.

Fuente: models.dev (https://models.dev/api.json), provider "opencode-go" —
la misma API que consume OpenCode. Solo se agregan entradas FALTANTES:
nunca se reprecian modelos ya cargados (el drift de ya precio-ados es solo
reporte, ver scripts/sync-prices.py).

1. Pagos: glm-5.4, longcat-2.5, minimax-m4, step-5 (precio verificado contra
   la API; si la API difiere de lo hardcodeado, aborta sin escribir).
2. Gratis: beam-contributor (0/0/0 en la API) + variantes -free de
   opencode-go/opencode que entraron desde la Fase 5 y faltan
   (subq-savant-1.4-free, muse-ember-1.1-free, hungerg-free,
   flint-v1.1-free, seaglass-alpha-free, tinsel-alpha-free): entrada
   0/0/0 free + alias a sí mismas para que normalize_model_name no las
   mande al canónico pago (mismo criterio que apply-phase5).
Solo afecta capturas futuras; el histórico no se toca.
"""
import fcntl
import json
import sys
import urllib.request
from datetime import datetime
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPT_DIR))

from stats_common import MODEL_COSTS_FILE, MODEL_ALIASES_FILE  # noqa: E402

API_URL = "https://models.dev/api.json"

# Precio esperado en opencode-go (input/output/cache[/cache_write] por 1M).
EXPECTED = {
    "glm-5.4": {"input": 1.4, "output": 4.4, "cache": 0.26},
    "longcat-2.5": {"input": 0.3, "output": 1.2, "cache": 0.006},
    "minimax-m4": {"input": 0.8, "output": 3.1, "cache": 0.05},
    "step-5": {"input": 1, "output": 2.7, "cache": 0.1},
}
EXPECTED_FREE = ["beam-contributor"]  # 0/0/0 en opencode-go

EXTRA_ALIASES = {
    "zai/glm-5.4": "glm-5.4",            # patrón zai/glm-5.3 existente
    "meituan/longcat-2.5": "longcat-2.5",  # patrón meituan/longcat-2.0
}


def fetch_api():
    req = urllib.request.Request(
        API_URL, headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def price_from_cost(cost):
    entry = {"input": cost["input"], "output": cost["output"]}
    if cost.get("cache_read") is not None:
        entry["cache"] = cost["cache_read"]
    if cost.get("cache_write"):
        entry["cache_write"] = cost["cache_write"]
    return entry


def main():
    api = fetch_api()
    go = api.get("opencode-go", {}).get("models", {})

    # Verificación contra la API: abortar si algo cambió.
    for name, exp in EXPECTED.items():
        m = go.get(name)
        assert m, f"{name} ya no está en opencode-go"
        got = price_from_cost(m.get("cost") or {})
        assert got == exp, f"{name}: API {got} != esperado {exp}"
    for name in EXPECTED_FREE:
        c = (go.get(name) or {}).get("cost") or {}
        assert c.get("input") == 0 and c.get("output") == 0, f"{name}: API ya no es 0: {c}"

    # Variantes -free genuinamente gratis (opencode-go + opencode), criterio Fase 5.
    free_new = []
    for prov in ("opencode-go", "opencode"):
        for name, m in api.get(prov, {}).get("models", {}).items():
            if not name.endswith("-free"):
                continue
            c = m.get("cost") or {}
            if c.get("input") not in (0, 0.0) or c.get("output") not in (0, 0.0):
                continue
            if name not in free_new:
                free_new.append(name)

    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    bdir = SCRIPT_DIR / "model_backups"
    bdir.mkdir(exist_ok=True)
    c_lock = MODEL_COSTS_FILE.with_suffix(".json.lock")
    a_lock = MODEL_ALIASES_FILE.with_suffix(".json.lock")
    added_costs, added_aliases = [], []

    with open(c_lock, "w") as lf1, open(a_lock, "w") as lf2:
        fcntl.flock(lf1, fcntl.LOCK_EX)
        fcntl.flock(lf2, fcntl.LOCK_EX)
        try:
            costs = json.loads(MODEL_COSTS_FILE.read_text())
            aliases = json.loads(MODEL_ALIASES_FILE.read_text())

            for name, exp in EXPECTED.items():
                if name not in costs:
                    costs[name] = exp
                    added_costs.append(name)
                if aliases.get(name) is None:
                    aliases[name] = name
                    added_aliases.append(name)
            for name in EXPECTED_FREE + free_new:
                tgt = aliases.get(name)
                tentry = costs.get(tgt) if tgt else None
                already_free = bool(tentry and tentry.get("input", 0) == 0
                                    and tentry.get("output", 0) == 0
                                    and tentry.get("free"))
                if already_free and tgt == name:
                    continue
                if name not in costs:
                    costs[name] = {"input": 0.0, "output": 0.0, "cache": 0.0, "free": True}
                    added_costs.append(name)
                if aliases.get(name) != name:
                    aliases[name] = name
                    added_aliases.append(name)
            for raw, canon in EXTRA_ALIASES.items():
                if aliases.get(raw) is None:
                    aliases[raw] = canon
                    added_aliases.append(raw)

            if not added_costs and not added_aliases:
                print("nada nuevo que agregar (idempotente).")
                return 0

            for src in (MODEL_COSTS_FILE, MODEL_ALIASES_FILE):
                (bdir / f"{src.stem}_pre_gomodels_{ts}{src.suffix}").write_text(src.read_text())
            MODEL_COSTS_FILE.write_text(json.dumps(costs, indent=2) + "\n")
            MODEL_ALIASES_FILE.write_text(json.dumps(aliases, indent=2) + "\n")
        finally:
            fcntl.flock(lf2, fcntl.LOCK_UN)
            fcntl.flock(lf1, fcntl.LOCK_UN)

    print("== entradas agregadas a model_costs.json (%d) ==" % len(added_costs))
    for n in added_costs:
        print("  %-32s %s" % (n, "free" if n in EXPECTED_FREE or n.endswith("-free") else "pago"))
    print("\n== aliases agregados (%d) ==" % len(added_aliases))
    for n in added_aliases:
        print("  %-32s -> %s" % (n, aliases.get(n)))
    print("\nbackup en model_backups/*_pre_gomodels_%s.json" % ts)
    return 0


if __name__ == "__main__":
    sys.exit(main())
