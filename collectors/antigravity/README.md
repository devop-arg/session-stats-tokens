# Colector de uso de Antigravity CLI (`agy`)

Dos scripts para llevar el consumo de tokens de Antigravity CLI a
session-stats. Solo biblioteca estándar, Python 3.8+.

- `agy_export.py`: corre **en la máquina donde está Antigravity**. Lee
  `~/.gemini/antigravity-cli/conversations/*.db`, decodifica el protobuf de
  `gen_metadata.data` y emite por stdout un JSON con requests y tokens por
  conversación y modelo.
- `agy_collect.py`: corre **en el servidor central** (capw). Ejecuta el
  exportador en cada host (local o por SSH), compara el `mtime_key` de cada
  conversación contra el estado guardado y deja un `.json.gz` en la bandeja de
  entrada que ingiere el proceso de siempre.

## Exportador

```
python3 agy_export.py [--root PATH] [--host LABEL] [--pretty]
```

- `--root` por defecto `~/.gemini/antigravity-cli` (con `expanduser`).
- `--host` por defecto el hostname corto.
- Se puede pipear por SSH sin copiar el archivo:
  `ssh devop python3 - --host devop < agy_export.py`.
- Nunca abre la base original: copia `<uuid>.db` y su `.db-wal` (si existe y
  no está vacío) a un directorio temporal y abre la copia. Así se lee lo que
  todavía está en el WAL y no se crean `-wal`/`-shm` junto al original.
- Si `--root` no existe devuelve `sessions: []` con una advertencia y código 0.
  Las advertencias también van a stderr con prefijo `agy_export: `.
- Una fila o una conversación ilegible se saltea con advertencia; no aborta el
  resto. Error inesperado fuera de una conversación: código 2.

### Formato de salida

```json
{"host": "devop", "generated_at": "2026-12-02T12:20:10", "exporter": "agy_export/1",
 "sessions": [
   {"id": "antigravity_<uuid>", "source": "antigravity", "timestamp": 1796100000,
    "requests": 39, "mtime_key": 1796100000123456789,
    "by_model": {"gemini-4-neon": {"requests": 39, "input": 144701, "output": 30333,
                                   "cache": 2158214, "cache_read": 2158214,
                                   "cache_write": 0, "reasoning": 14639}}}
 ],
 "warnings": []}
```

- `timestamp`: mínimo de `steps.metadata` (epoch en segundos, 2020–2100); si
  no hay, mtime del `.db`.
- `mtime_key`: `max(mtime_ns del .db, mtime_ns del .db-wal)`.
- Semántica de tokens: `input` = campo 2; `output` = campo 3 (ya incluye el
  thinking); `reasoning` = campo 9 (no se suma a `output`); `cache` =
  `cache_read` = campo 5; `cache_write` = campo 4 (hoy nunca aparece; si
  aparece se suma y se advierte).
- Dedupe por `request_id` (campo 20, orden variable). Filas sin `request_id`
  se cuentan igual y se advierte.

## Colector

```
python3 agy_collect.py [--config PATH] [--hosts a,b] [--incoming DIR]
                       [--state PATH] [--all] [--dry-run] [--timeout SEG]
```

- `--incoming` por defecto `~/incoming`; `--state`
  `~/.local/state/session-stats/antigravity-state.json`; `--timeout` 120 s.
- `--all` ignora el estado (backfill). `--dry-run` no escribe nada.
- Un host caído se loguea y se sigue con el siguiente; el código de salida es 0.

### Config de hosts

`~/.config/session-stats/antigravity-hosts`, una línea por host:

```
# alias [root]
local
devop
capw /home/capw/.gemini/antigravity-cli
```

- `#` comenta; líneas vacías se ignoran.
- El alias `local` ejecuta el exportador con `sys.executable` en esta máquina.
  Cualquier otro alias se ejecuta por
  `ssh -o BatchMode=yes -o ConnectTimeout=15 <alias> python3 - --host <alias>`,
  pasando el script por stdin.
- El segundo campo es `--root` opcional (se pasa al exportador). Con `--hosts`
  se reemplaza la lista de alias, pero los roots se siguen leyendo de la config.
- Si la config no existe se usa solo `local`.
- Para agregar un host: asegurar SSH con clave (BatchMode) y agregar la línea.
  No hace falta copiar `agy_export.py` al host.

### Delta y estado

- Solo pasan las sesiones cuyo `mtime_key` difiere del estado (o todas con
  `--all`). Si no pasa ninguna no se escribe archivo.
- Payload: `{"host", "generated_at", "sessions"}` sin `mtime_key` en cada
  sesión, gzip. Se escribe primero `<incoming>/.<nombre>.part` y después
  `os.replace` a `session-delta-agy-<host>-<AAAAMMDD-HHMMSS>.json.gz`.
- El estado (`{"<id>": {"host", "mtime_key"}}`) se actualiza **después** del
  delta, con archivo temporal + `os.replace`.
- Log por host:
  `[2026-12-02 12:30:00] agy devop: 4 conversaciones, 1 con cambios -> ...`
  o `... sin cambios`.

## Límites

- Asume el esquema protobuf verificado (campos 2/3/5/9 dentro del uso). Campos
  nuevos producen advertencia, no error.
- Si una conversación está escribiéndose justo al copiar, puede leerse un
  estado intermedio; el siguiente ciclo lo corrige porque `mtime_key` cambia.
- `output < reasoning` en una fila se advierte (rompería el supuesto de que el
  campo 3 incluye el 9).
- No hay dedupe entre conversaciones distintas, solo dentro de cada una.

## Tests

```
python3 -m unittest collectors/antigravity/test_agy_export.py -v
```
