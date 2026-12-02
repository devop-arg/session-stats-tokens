# Session Stats Tokens

Track token usage and estimated costs across Kilo, OpenCode, Codex, Hermes, ZCode, and Claude Code sessions.

![License](https://img.shields.io/badge/license-MIT-blue.svg)

## Features

- **Multi-tool**: Reads from Kilo (SQLite), OpenCode (SQLite), Codex (JSONL), Hermes (SQLite), ZCode (JSONL), and Claude Code (JSONL)
- **Auto-detection**: Finds the most recently active session across all tools
- **Token tracking**: Input, output, cache, and reasoning tokens per model
- **Cost estimation**: Based on hardcoded per-model pricing ($/1M tokens)
- **Persistent history**: Sessions saved to `session_history.db` (SQLite), survives chat deletion
- **Auto-capture**: Cron-ready `--capture-all` mode for background persistence

## Requirements

- **Python** 3.8+ with `sqlite3`

## Installation

```bash
git clone https://github.com/devop-arg/session-stats-tokens.git
cd session-stats-tokens
chmod +x session-stats session-stats-history session-stats-period

# Add to PATH
mkdir -p ~/.local/bin
ln -sf "$(pwd)/session-stats" ~/.local/bin/session-stats
ln -sf "$(pwd)/session-stats-history" ~/.local/bin/session-stats-history
ln -sf "$(pwd)/session-stats-period" ~/.local/bin/session-stats-period
ln -sf "$(pwd)/session-stats-models" ~/.local/bin/session-stats-models
```

## Usage

```bash
session-stats              # Current session stats (auto-detects tool)
session-stats --capture-all # Persist ALL sessions from all sources
session-stats-history       # Full historical summary
session-stats-period day    # Today
session-stats-period week   # Last 7 days
session-stats-models        # Interactive model/price manager
```

### Sample Output

```
📊 Current Session [OpenCode] (Buscar script tokens opencode): 62 req | In: 193.8K | Out: 14.7K
   └─ ds-v4-flash: 62 req, in:3.1M (cache:2.9M), out:14.7K, cost:$0.1137

💰 Session Cost: $0.1137 - Historical Total (371 sessions): $1261.44
```

### Cron Auto-Capture (Recommended)

Prevents data loss when chat sessions are deleted:

```cron
*/5 * * * * /path/to/session-stats --capture-all >> /path/to/capture.log 2>&1
0 0 * * * rm -f /path/to/capture.log
```

### Data Backup (Automático)

- **Cada 5 min**: `session-stats --capture-all` persiste sesiones a `session_history.db`
- **Diario 6 AM**: backup SQLite con rotación de 7 días en `db_backups/`
- Cron configurado localmente, no trackeado en el repo

### Consistencia de capturas por modelo

- **Codex**: las sesiones se actualizan en cada ejecución de
  `--capture-all`. Sus contadores crecen de forma monotónica, por lo que una
  captura temprana no congela el uso de una sesión todavía activa.
- **OpenCode y Kilo**: el desglose se reconstruye desde todos los mensajes de
  la sesión, conservando los tokens y requests de cada modelo usado. Sólo se
  eliminan filas de modelos residuales si los totales reconstruidos coinciden
  exactamente con los de la sesión persistida; ante cualquier diferencia se
  preservan los datos históricos.
- **Hermes** registra un modelo por sesión. **Cursor** conserva el desglose que
  expone su hook local, pero no se depura automáticamente porque esos eventos
  pueden no contener el historial completo.
- **Grok CLI** no expone tokens reales locales: `totalTokens` se usa como
  estimación de contexto y se reparte con una heurística 85/15. Sus tokens y
  costos son orientativos, no adecuados para comparaciones precisas.

### SQLite Schema Migrations

`session-stats` and the web dashboard call `init_db()` on startup. This creates
missing tables and applies non-destructive schema migrations, including the
`cache_read_tokens` and `cache_write_tokens` columns used to separate cache
reads from cache writes.

If a restored or old `session_history.db` fails with `no such column:
cache_read_tokens`, run:

```bash
python3 -c 'import stats_common; stats_common.init_db()'
session-stats --capture-all
```

### Cache Ratios en la Web

El dashboard muestra dos métricas de cache con alcances distintos:

- **Cache Ratio** del encabezado: ratio global histórico sobre sesiones
  elegibles. Una sesión con menos de 5 requests se incluye; con 5 o más,
  necesita un ratio de cache de al menos 5%.
- **Proporción de cache — sesiones elegibles**: ratio global y por modelo usando
  únicamente las filas de modelos pertenecientes a sesiones elegibles. Los
  misses dentro de una sesión elegible permanecen en el denominador. Una sesión
  de 5 o más requests con ratio menor al 5% se excluye completa, incluidos todos
  sus modelos; tokens, requests, costos y datos históricos no se modifican.

El ratio se calcula con la semántica de cada fuente: Codex usa el input que ya
incluye cache; las demás fuentes usan input más cache read. Para las fuentes
que facturan el cache write aparte y no incluyen cache en el input (claude,
hermes), el cache write también suma al denominador: es cache miss facturado
(decisión del dueño, 2026-09-23). El umbral se evalúa
con el valor sin redondeo y `cache_write_tokens` no cuenta como cache leído.
Cuando no hay sesiones elegibles con cache medible, el ratio mostrado es `0%`
por compatibilidad del payload, pero no representa un hit observado.

## Repository Strategy

Este proyecto mantiene **dos remotos** con contenido diferente:

| Remote | URL | Branch | Contenido |
|--------|-----|--------|-----------|
| `private` | `github.com:devop-arg/session-stats-tokens-private.git` | `main` | **Canónico**: scripts + datos de sesión (JSON, DB, backups) |
| `origin` | `github.com:devop-arg/session-stats-tokens.git` (público) | `public` | **Sanitizado**: solo scripts, sin datos de usuario |

### Reglas

1. **Trabajar siempre en `main`** (local). `main` trackea `private/main`.
2. **Commitear y pushear al privado** como respaldo:
   ```bash
   git push private main
   ```
3. **Sincronizar al público** con `sync-public.sh`:
   ```bash
   ./sync-public.sh
   ```
   Esto mergea `main` a `public`, excluye datos sensibles y pushea a `origin/public`.

### Barreras automáticas anti-leak (incidente 2026-08-24)

La separación privado/público no depende de recordar reglas:

- **Hook `pre-push`** (`.git/hooks/pre-push`): rechaza cualquier push a
  `origin` cuyo árbol contenga datos sensibles, y cualquier push a
  `private/main` que no incluya la DB. Saltearlo requiere `--no-verify`
  explícito (prohibido salvo causa justificada).
- **`sync-public.sh` se auto-verifica**: chequea el commit local antes de
  pushear (paso 5b) y ambos remotos después (paso 7b); aborta ante cualquier
  rastro de datos sensibles.
- El script usa `git rm --cached` para excluir datos: **no volver a
  `git rm -f`** (con la DB como modificación del squash, `-f` fallaba en
  silencio y el commit público salía con la DB adentro).

Si el repo se reclona, restaurar el hook desde `.git/hooks/pre-push` (está
versionado su lógica en este README; copiarlo de otra máquina o recrearlo).

### ¿Qué se excluye del público?

Los siguientes archivos están en `.gitignore` del branch `public`:
- `session_history.json` — historial con nombres de sesiones, costos, tokens
- `session_history.db` — misma información en SQLite
- `codex_sub_costs.json` — costos locales de suscripción Codex
- `db_backups/` — backups de la DB
- `capture.log` — log de capturas

En el branch `main` (privado) estos archivos **sí** están trackeados para backup.

### Commit Hygiene

- **Idioma**: español (consistente con el proyecto)
- **Formato**: `tipo: mensaje imperativo` — ej: `fix: corregir hermes priority`, `feat: agregar dashboard`, `docs: actualizar README`
- **Tipos**: `fix:`, `feat:`, `docs:`, `chore:`, `refactor:`
- **Sin datos sensibles**: no incluir nombres de sesiones, proyectos del usuario, costos específicos ni rutas locales en los mensajes de commit (se pushean al repo público)
- **Antes de pushear al público**: revisar el diff del commit con `git diff --cached` para confirmar que no hay secretos

## Files

| File | Description | Trackeado |
|------|-------------|:---------:|
| `session-stats` | Main script: current session + `--capture-all` | ✅ ambos |
| `session-stats-history` | Full historical summary | ✅ ambos |
| `session-stats-period` | Filter by day/week/month | ✅ ambos |
| `session-stats-models` | Interactive model/price/alias manager | ✅ ambos |
| `stats_common.py` | Shared module: model costs, DB readers, cost calculation | ✅ ambos |
| `model_costs.json` | Model prices (managed by `session-stats-models`) | ✅ ambos |
| `model_aliases.json` | Model name aliases (managed by `session-stats-models`) | ✅ ambos |
| `session_history.json` | Persistent history con nombres, costos, tokens | ✅ privado ❌ público |
| `session_history.db` | Historial en SQLite | ✅ privado ❌ público |
| `codex_sub_costs.json` | Costos locales de suscripción Codex | ✅ privado ❌ público |
| `db_backups/` | Backups diarios de la DB (rotación 7 días) | ✅ privado ❌ público |
| `capture.log` | Log de capturas cron | ❌ ninguno |
| `collectors/antigravity/` | Colector de Antigravity CLI por SSH (`agy_export.py`, `agy_collect.py`, tests) | ✅ ambos |
| `agy_collect.log` | Log del colector de Antigravity (se borra cada 24 h) | ❌ ninguno |

## Data Sources

| Tool | Path | Format |
|------|------|--------|
| Kilo | `~/.local/share/kilo/kilo.db` | SQLite |
| OpenCode | `~/.local/share/opencode/opencode.db` | SQLite (v1.3.0+) |
| OpenCode | `~/.local/share/opencode/storage/message/` | JSON (v1.1.x fallback) |
| Codex | `~/.codex/sessions/**/*.jsonl` | JSONL |
| Hermes | `~/.hermes/state.db` | SQLite |
| Cursor | `~/.cursor/usage-events.jsonl` | JSONL (hook local) |
| Grok CLI | `~/.grok/sessions/**/summary.json` | JSON + estimación de contexto |
| ZCode | `~/.zcode/cli/rollout/model-io-sess_*.jsonl` | JSONL (usage real por request) |
| Claude Code | `~/.claude/projects/*/<uuid>.jsonl` | JSONL (usage real por request) |
| Antigravity CLI | `~/.gemini/antigravity-cli/conversations/<uuid>.db` (en cualquier VPS) | SQLite + protobuf; pull por SSH vía `collectors/antigravity/` |

### Antigravity CLI (fuente `antigravity`)

- **No lo lee `--capture-all`**: el colector central `collectors/antigravity/agy_collect.py`
  (cron en capw, minuto 2/7/12…) ejecuta `agy_export.py` en cada host de
  `~/.config/session-stats/antigravity-hosts` (`local` o un alias SSH, pasando el
  script por stdin: no se instala nada en el host) y deja un delta en `~/incoming`,
  que ingiere `merge_central/ingest.py` como los de opencode/zcode.
- **Agregar un VPS**: SSH con key en `~/.ssh/config` (BatchMode) y una línea con el
  alias en ese archivo. Backfill: `agy_collect.py --hosts <alias> --all`.
- **Semántica**: `input` = solo no cacheado, `output` ya incluye el thinking
  (`reasoning` se informa aparte y no se cobra dos veces), `cache_read` = lectura de
  caché; no reporta escritura de caché. Precio: `gemini-4-neon` es una estimación.
- Detalle del protobuf, dedupe y límites: `collectors/antigravity/README.md`.

### Claude Code (fuente `claude`)

- **Descubrimiento**: un JSONL por sesión en `~/.claude/projects/<cwd-slug>/`.
  Un mismo `sessionId` puede aparecer en varios directorios (resume desde otro
  cwd): se agrupa por `sessionId` y se suman todos los archivos. Las sesiones
  bridge/sdk-cli sin llamadas al modelo se descartan (`has_real_usage_claude`).
- **Semántica de tokens (Anthropic)**: `input_tokens`, `cache_read_input_tokens`
  y `cache_creation_input_tokens` son campos separados (ninguno incluye al otro).
  Mapeo: `cache_read` → columna `cache_read_tokens` (precio `cache`),
  `cache_creation` → columna `cache_write_tokens` (precio `cache_write`).
- **Dedupe (2026-09-23)**: el JSONL re-emite cada evento `assistant` 2-5 veces
  (mismo `message.id` + `requestId`, usage idéntico). El parser dedupea por
  `message.id` (1 request por id, merge `max()` por campo); sin id no se
  dedupea. Sin esto tokens/requests/reasoning quedan inflados ~2.4x.
- **Costo y tokens**: si el JSONL trae evento `cost-state` con `totalCostUSD > 0`,
  el costo y los tokens de `modelUsage` son autoritativos (los factura aunque el
  evento `assistant` no haya quedado persistido, e incluye modelos sin eventos
  propios, ej. el haiku generador de títulos; para esos, requests=1). Fallback:
  eventos deduplicados + estimación con `calculate_cost(source="claude")`.
- **Upsert**: en `--capture-all` se re-captura (upsert) toda sesión cuyo JSONL
  tenga mtime < 15 min; las más viejas usan skip-if-exists. Las sesiones son
  cortas y el recambio alto: sin la ventana, una sesión que cierra entre dos
  captures quedaría congelada a mitad de consumo.
- **Retención**: Claude Code limpia sesiones viejas; una que muere antes del
  primer capture del cron se pierde para siempre (aceptado).

### Precios de cache_write (Anthropic)

`calculate_cost` acepta `cache_write_tokens` y un precio opcional `"cache_write"`
en `model_costs.json`. Si el modelo no tiene ese precio pero la fuente marca
`cache_write_billable: True` en `SOURCE_CACHE_SEMANTICS`, se cobra al precio de
input (retrocompatible). Para `claude-opus-5-5` los precios fueron calibrados
empíricamente contra `totalCostUSD` de 3 sesiones reales (match exacto):

```json
"claude-opus-5-5": { "input": 4, "output": 20, "cache": 0.2, "cache_write": 8 }
```

`cache_write: 8` corresponde a escritura de cache con TTL 1h (~2x input). Son
precios de suscripción reverse-engineered, no tarifa API publicada: si Anthropic
cambia lo que cobra la sub, recalibrar comparando tokens contra un nuevo
`totalCostUSD`.

## Model Pricing

Costs per 1M tokens (USD). Some models include cache pricing.

- **Auto-seed**: `session-stats --capture-all` siembra automáticamente en
  `model_costs.json` los modelos usados en la DB que aún no tienen precio, con
  `0/0/0` (idempotente). Ya no hace falta darlos de alta a mano.
- **Edición**: la UI web (`/models`) permite editar los precios de los modelos
  ya presentes (input/output/cache). No se pueden crear modelos desde la UI;
  los nuevos aparecen solos vía auto-seed al ser usados.
- **Gestión alternativa**: el CLI `session-stats-models` permite
  agregar/editar/borrar modelos y aliases, y listar huérfanos/sin uso.
  Precios en `model_costs.json`, aliases en `model_aliases.json`.
- **Costos Codex**: `/api/subscription-estimate` agrega automáticamente los
  modelos usados cuyo nombre contiene `gpt` a `codex_sub_costs.json` con costo
  `0` si todavía no existen. El selector de `/costos` los muestra como
  `costo pendiente`; el precio Codex real se carga luego con **Guardar**.
  Actualizar los precios API no modifica `cost_sub`: son valores independientes.

El costo se calcula en `stats_common.calculate_cost` como
`input·price_in + output·price_out + cache_tokens·price_cache [+ cache_write_tokens·price_cache_write]`
(si el modelo no registra cache tokens, el término cache es 0 da igual el precio).

### Tiers de contexto: NO soportados

models.dev expone precios por tier (`tiers`, `context_over_200k`) para modelos
como `gpt-5.6-*`, `claude-haiku-5-5` o `minimax-m3`. **No se aplican**: la DB
no guarda el tamaño de contexto por request, así que solo el precio plano es
facturable. Para estos modelos se declara el precio del tier base (el de
contexto estándar); sesiones muy largas quedan sub-facturadas y sesiones cortas
sobre-facturadas en proporción pequeña. Si algún día se persiste el contexto
por request, `calculate_cost` deberá extenderse antes de tocar `model_costs`.

### Sync con models.dev

`scripts/sync-prices.py` compara `model_costs.json` contra
`https://models.dev/api.json`:

- `--dry-run` (default): lista pendientes completables (0/0/0 con uso) y el
  drift de los ya precio-ados. **Nunca escribe.**
- `--apply-pending`: completa SOLO pendientes con uso cuyo precio matcheado
  sea no-cero (prioridad: opencode-go > anthropic > openai > openrouter).
  Nunca toca entradas ya precio-adas.

Los precios "reverse-engineered" (ej. `cache_write: 8` de `claude-opus-5-5`,
calibrado contra `totalCostUSD`) NO deben pisarse con los de models.dev: el
sync solo reporta drift, no lo aplica.


### Comparador de costos en Android (`/costos`)

En viewports mobile (`≤768px`), la tabla completa se reemplaza por un comparador
compacto compatible con Chrome y Firefox Android:

- muestra el modelo Codex elegido, los 5 costos efectivos inmediatamente más
  baratos y los 5 inmediatamente más caros;
- compara **Costo por API** contra **Costo efectivo por suscripción**;
- muestra ahorro/multiplicador y el punto de equilibrio en tokens y porcentaje
  de la capacidad estimada;
- conserva la tabla y el ordenamiento completos en desktop.

El `cost_sub` guardado manualmente es la fuente de verdad. Un modelo Codex sin
precio usa `cost_api / 20` únicamente para ubicarlo en la comparación, bajo el
supuesto `$20 de suscripción ≈ $400 de API`. Ese fallback no se persiste y la
interfaz mantiene visible `precio pendiente` hasta que se guarde un valor real.

Pruebas de lógica:

```bash
node --test stats-web/tests/costos-logic.test.js
```

### Siempre muestra Hermes aunque esté cerrado

Si `session-stats` siempre muestra `[Hermes]` incluso después de cerrarlo y ya abriste OpenCode/Kilo, es probable que Hermes haya dejado una sesión abierta (sin `ended_at` en `~/.hermes/state.db`).

Para solucionarlo, cerrar todas las sesiones abiertas de Hermes:

```bash
sqlite3 ~/.hermes/state.db "UPDATE sessions SET ended_at = started_at + 60 WHERE (ended_at IS NULL OR ended_at = 0) AND input_tokens > 0;"
```

Esto ocurre cuando el proceso de Hermes se mata abruptamente (ej: `kill`, crash del sistema, cierre del terminal padre) antes de cerrar la sesión correctamente.

## Troubleshooting

### "No active session found"
- Make sure at least one tool (Kilo, OpenCode, Codex, Hermes, or Claude Code) has an active session with token usage
- Kilo: `~/.local/share/kilo/kilo.db` must exist
- OpenCode: `~/.local/share/opencode/opencode.db` must exist
- Codex: `~/.codex/sessions/` must exist
- Hermes: `~/.hermes/state.db` must exist
- Claude Code: `~/.claude/projects/` must exist (sesiones sin llamadas al modelo se descartan)

### History lost after deleting a chat session
- Set up the cron auto-capture (see above) to persist sessions before deletion
- Run `session-stats --capture-all` to recover any uncaptured sessions

## License

MIT — see [LICENSE](LICENSE)
