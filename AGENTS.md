# session-stats

> **Mantener actualizado.** Si cambian paths, archivos críticos o procedimientos de recuperación, editar este archivo y commitear.

## Publicación al público (a prueba de boludos)

> **Regla dura (incidente 2026-08-24)**: la rama canónica del repo público
> es **`origin/public`**, NO `origin/main`. `origin/main` es un espejo
> sanitizado que mantiene el script `sync-public.sh`.

La protección **no depende de leer documentación**: está automatizada en dos
barreras duras.

### Barrera 1 — hook `pre-push` (`hooks/pre-push`, vía `core.hooksPath`)

Corre en TODO `git push`, venga de donde venga:

- Push a `origin` con datos sensibles (`session_history.db/json`,
  `codex_sub_costs.json`, `db_backups/*.db`, `capture.log`) en el árbol → **RECHAZADO**.
- Push a `private/main` sin `session_history.db` → **RECHAZADO** (evita commits incompletos).

Saltearlo requiere `--no-verify` explícito. Si un agente lo usa sin causa
justificada, es una violación grave. El hook está versionado en `hooks/`;
si se reclona el repo, reactivarlo con `git config core.hooksPath hooks`.

### Barrera 2 — verificaciones dentro de `sync-public.sh`

El script se auto-verifica: chequeo anti-leak del commit ANTES de pushear
(paso 5b) y de los remotos DESPUÉS (paso 7b). Si falla, aborta sin pushear.

### Flujo correcto

1. Trabajar y commitear en `main` (trackea `private/main`). Si vas a tocar el
   propio `sync-public.sh` u otro archivo trackeado, **commitear ANTES de
   correr el script**: su paso 2 hace `checkout public --force` y descarta
   cambios sin commitear (pasó de verdad: el script se borró su propio fix).
2. `git push private main` — respaldo completo (con DB).
3. `./sync-public.sh ["mensaje"]` — publica al público SIN datos sensibles.

Nunca `git push origin <cualquier cosa>` a mano. No hace falta: el paso 3
hace todo y verifica solo.

### Detalle técnico por el que se filtró la DB (para no olvidarlo)

El bug original era `git rm -f` después del `merge --squash`: cuando la DB
venía como MODIFICACIÓN (M) del squash, el `git rm -f` fallaba silenciosamente
(la DB tenía cambios locales del cron cada 5 min) y el commit público salía
con la DB adentro. Ahora el script usa `git rm --cached -f` (saca del índice
cualquier estado A/M) más resolución explícita de conflictos modify/delete.
**No volver a `git rm -f`.**

## ⚠️ `session_history.db` y datos sensibles

- **Público (`origin`): JAMÁS.** Ni trackeado ni forzado. El `.gitignore` lo
  excluye; si necesitás `-f` para subirlo a `origin`, ALGO ESTÁ MAL: frenar.
- **Privado (`private`): sí, trackeado.** Desde el working tree se commitea con
  `git add -f session_history.db` (el `-f` es necesario porque el `.gitignore`
  lo ignora globalmente) y se verifica post-push:
  ```bash
  git ls-tree -r private/main --name-only | grep session_history.db
  ```
- **Cron `*/5 * * * * --capture-all` toca la DB constantemente**: puede dejar
  la DB "modificada" en cualquier momento y hacer fallar `git rm`/`add`/push.
  Ante ese fallo, usar las formas forzadas (`git add -f`, `git rm -f`,
  `git checkout -f`) sabiendo por qué se usan.
- Operaciones destructivas (`reset --hard`, `stash pop`, `rebase`) pueden
  borrarla sin aviso. Antes: `cp session_history.db /tmp/session_history.db.bak`.
  Si ya se borró: restaurar desde `db_backups/` + `session-stats --capture-all`.
- **`sync-public.sh` no debe borrar `db_backups/*.db`** (bug corregido
  2026-10-27): el `rm -f db_backups/*.db` del paso 4 wipeaba la rotación diaria
  en cada publicación. Los backups están **trackeados en el repo privado**
  (`db_backups/` ya no está en `.gitignore`); `git rm --cached` los saca del
  índice público y el hook `pre-push` + la verificación anti-leak los bloquean
  si intentan irse a `origin`. Solo hay que borrar del disco los sensibles de
  la raíz, que el `checkout main` restaura por estar trackeados.

## Lecciones del incidente 2026-08-24

1. **Leer TODA la sección "Repository Strategy" del README antes de cualquier
   operación git** — no la primera línea. El error original fue pushear a
   `origin/main` directo sin haber leído que la canónica es `origin/public`.
2. **Verificar el árbol remoto post-push SIEMPRE** (`git ls-tree -r <ref>`),
   aunque el push haya "salido bien". Un push exitoso puede llevarse datos
   sensibles adentro.
3. **Ante fallo "raro" de git (rm que no borra, add que ignora), investigar la
   causa real** — casi siempre hay un `.gitignore`, un estado unmerged o el
   cron de captura en el medio.

## `model_costs.json` (precios)

- Editado por la UI web (`/models`) y por `session-stats-models`.
- `session-stats --capture-all` auto-sembra modelos usados sin precio en `0/0/0`.
- **Backup automático**: antes de cada guardado la UI copia el archivo actual a
  `model_backups/model_costs_<timestamp>.json`.
- **Escritura**: in-place (truncate + write + fsync) bajo `fcntl.flock` en
  `model_costs.json.lock`. No usar `os.replace`/`tempfile`: en este entorno
  falla con `EBUSY` dentro del proceso uvicorn.
- **Si se corrompe** (parseo JSON inválido): restaurar la última copia buena
  desde `model_backups/`; el save devuelve error 500 claro si el archivo está
  corrupto en lugar de corromperlo.

## Migraciones SQLite

`session-stats` y `stats-web` deben ejecutar `init_db()` al arrancar para aplicar
migraciones no destructivas sobre bases existentes. Si una DB restaurada falla
con `no such column: cache_read_tokens`, ejecutar:

```bash
python3 -c 'import stats_common; stats_common.init_db()'
session-stats --capture-all
```

## ZCode (rollouts + DB interna)

ZCode se captura desde **dos fuentes** en cada `--capture-all`; ambas usan la
misma key `zcode_<sessionId>` y como la DB interna siempre reporta ≥ rollout,
el upsert MAX de `save_session` converge sin duplicar.

| Fuente | Path | Cubre |
|---|---|---|
| Rollouts JSONL | `~/.zcode/cli/rollout/model-io-sess*.jsonl` | Formato viejo `model-io-sess_<uuid>` (hasta ~2026-09-13), actual `model-io-session_<hash>`, subagentes `subagent_agent_*` y workflows `dwf-*`. El glob unificado `model-io-sess*` cubre todos. |
| DB interna | `~/.zcode/cli/db/db.sqlite`, tabla `model_usage` (1 fila por request) | Lo que el rollout PIERDE: compactación de contexto (reinicia el JSONL a cero con el mismo sessionId) y borrado del rollout al cerrar sesión/workflow (tramo final o workflows <5min enteros). |

- Semántica verificada 2026-10-23 (idéntica en ambas fuentes): `inputTokens`
  INCLUYE `cacheReadTokens`; `cacheWriteTokens` siempre 0 (ZAI). En la DB
  interna las columnas análogas son `input_tokens` / `cache_read_input_tokens`
  / `cache_creation_input_tokens`, y `started_at` es epoch ms (se convierte a
  ISO Z).
- Filtro: solo filas con `input+output > 0` (excluye requests cancelados sin
  usage, igual que `has_real_usage_zcode` hace con el rollout).
- La DB se abre `mode=ro` por URI (WAL activo de zcode, sin bloquear).
- Bonus de `model_usage` (aún no explotado): `time_to_first_token_ms` (TTFT
  real medido) y `reasoning_tokens` por columna.
- Si zcode cambia el esquema en una actualización, `get_zcode_sqlite_*`
  devuelve `[]` silenciosamente y la fuente rollout sigue capturando.

## OpenCode v2 (`opencode2`)

`opencode2` es el CLI v2 de OpenCode (`@opencode-ai/cli`, binario `~/.local/bin/opencode2`).
**Comparte la misma DB** (`~/.local/share/opencode/opencode.db`) con opencode v1
(`opencode-ai` 1.x) pero con tablas propias:

| Dato | v1 (opencode) | v2 (opencode2) |
|------|---------------|----------------|
| Sesiones | tabla `session` | tabla `session_v2` (contiene TODAS, incl. migradas) |
| Mensajes | tabla `message` (JSON con `role`, modelo en `model.modelID`) | tabla `session_message` (columna `type` en vez de `role`; modelo en `model.id`) |

- **Lectura dual con dedupe**: `get_opencode_sessions()` /
  `get_opencode_sqlite_sessions()` leen `session_v2` + `session` (dedupe por id,
  prevalece v2) y los mensajes de `session_message` + `message` (dedupe por
  `data_str` para no duplicar los mensajes migrados de v1→v2).
- **Upsert de la sesión activa**: desde 2026-08-14 la sesión de opencode con
  `time_updated` más reciente se persiste SIEMPRE (`_save_upsert`) en cada
  `--capture-all` (cron cada 5 min o manual), porque las sesiones v2 viven
  abiertas mucho tiempo y con skip-if-exists quedaban congeladas en el primer
  capture. El resto de las sesiones sigue con skip if exists (captura única).
- `has_real_usage_sqlite` consulta `session_message` primero y cae a `message`
  si la tabla no existe (DB de v1 puro).
- El filtro de mensajes usa `role` (v1) o ausencia de `role` + columna
  `type='assistant'` (v2).

### ⚠️ Dedupe v1/v2 por ID de mensaje (fix 2026-08-14)

La migración opencode v1→v2 **copia** sesiones y mensajes (mismos `id`) pero
**transforma el formato del `data`** (v1: `role/parentID/modelID` → v2:
`type/content`). Por eso el dedupe por `data_str` da **0 coincidencias** y el
cron contaba cada mensaje migrado **2 veces** (requests/tokens/costos x2 para
~250 sesiones tras la reinstalación de opencode2).

**Fix**: las 3 funciones que leen mensajes (`get_opencode_sqlite_sessions` en
`stats_common.py`, `has_real_usage_sqlite` y `get_session_stats_sqlite` en
`session-stats`) dedupean por **`id` de mensaje** (`SELECT id, data FROM ...`)
además de `data_str`. Al tocar cualquiera de esas funciones, mantener AMBOS
dedupes (por id entre tablas, por data_str dentro de la misma tabla).

**Recuperación de una DB duplicada**: comparar contra el backup diario
(`db_backups/`), borrar solo las sesiones que existen en la fuente
(`SELECT id FROM session_v2 UNION SELECT id FROM session`) — las sesiones de la
era JSON (v1.1.x) viven SOLO en `session_history.db` y se pierden si se borran
(no son re-capturables). Re-capturar con `--capture-all`.

### Limpieza de opencode.db (2026-08-14)

- Borradas las 36 sesiones de abril (session_v2/session_message/part/message) +
  VACUUM → opencode.db pasó de 955 MB a 373 MB. El historial ya estaba
  capturado en session_history.db (el dashboard no pierde nada).
- Vacía la tabla v1 (`message`/`session`): eran copias duplicadas de los
  mensajes migrados (~15 MB). session-stats la maneja con try/except.
- opencode v1 sigue instalado (`~/.local/bin/opencode`): si se abre, verá el
  historial v1 vacío (todo lo suyo está migrado a v2).

## Auth del dashboard (cookie de sesión)

- **Reemplaza al Basic Auth de nginx**: login por cookie firmada `stats_session`
  (90 días) vía endpoint `/login`; nginx valida con `auth_request` → `/__auth`.
- **Secreto de firma**: `stats-web/.session_secret` (gitignored, 600). Si se
  borra o cambia, todas las cookies quedan inválidas (hay que re-loguear).
- **Credenciales**: el backend valida contra `/etc/nginx/.htpasswd-stats`
  (Apache `$apr1$`, requiere `passlib` instalado en `~/.local`).
- **Si un backup/restore mueve `stats-web/` a otra máquina**, regenerar el
  `.session_secret` (o copiarlo junto con el directorio) para no invalidar
  sesiones existentes.

## Fuentes Hermes, modelos y totales (2026-10-27)

- **Fuentes Hermes**: `HERMES_SOURCES_SQL` en `stats_common.py` es la única
  lista (`cli, telegram, subagent, discord, cron, oneshot, local`) y la usan
  las TRES queries (listado, `has_real_usage_hermes`, `get_hermes_session_stats`).
  Si las tres no coinciden, la sesión se lista pero no se captura. `cron`,
  `oneshot` y `local` estaban afuera: 113 sesiones / ~$0.65 invisibles.
- **Sesiones abiertas**: Hermes solo persiste al cerrar. Las huérfanas
  (`ended_at IS NULL`) se cierran con `end_reason='stale_cleanup'`; si no, no se
  capturan sus tokens y `session-stats` las muestra como "sesión actual"
  (el cutoff de 6 h en `session-stats` evita el segundo problema, no el primero).
- **Normalización de modelos**: `normalize_model_name()` quita sufijos entre
  corchetes (`claude-opus-5-5[1m]` → `claude-opus-5-5`). Claude Code usa el
  label `[1m]` solo en `modelUsage` (evento `cost-state`): sin normalizar se
  duplican filas de `model_usage` con los mismos tokens y costo.
- **Aliases**: un modelo pago con nombre corto (ej. `deepseek-flash` →
  `deepseek-v4.1-flash`) va en `model_aliases.json`. **Nunca** sembrarlo con
  precio `0.0`: eso anula el fallback y factura $0 para siempre.
- **Totales**: `recalculate_historical_cost()` suma el costo **almacenado** por
  modelo (`model_usage.cost`), no lo recalcula con los precios de hoy; el
  recálculo desalineaba el CLI con la DB (gpt-5.4: -$38). El total incluye
  `legacy` (por eso difiere de `/api/summary`, que lo excluye).
- **`session-stats-history` (2026-10-27)**: tenía doble conteo (`monthly[].requests`
  = 2,0x) por sumar a mano en los callers Y dentro de `add_to_month()`, y
  recalculaba costos con `calculate_cost(..., source=None)` (3,3x: cobraba input
  completo + cache a Codex/ZCode). Ahora `add_totals()` escribe los totales del
  mes desde la fila `sessions` y `add_model_usage()` solo el desglose; el costo
  sale de `model_usage.cost` almacenado. Verificación: ratio 1.00 contra
  `SUM(...) FROM sessions`.
- **Dedupe de `model_usage` (2026-10-27)**: Hermes reporta contadores
  ACUMULADOS por sesión, pero `save_session()` upsertea por nombre de modelo
  crudo. Cada vez que cambió el label/alias (ox-alpha → glm-5.3 →
  glm-5.3-flash, deepseek-v4-flash → -0731, etc.) se insertó una fila NUEVA con
  los totales completos de la sesión, y `sessions.cost` quedó como la SUMA de
  esos snapshots (hasta 6x en una sesión).
  **Regla de detección**: dentro de una sesión, filas con vector de tokens
  idéntico `(requests, input, output, cache)` al de la fila `sessions` y con
  tokens > 0 son snapshots de la misma sesión (los grupos en cero son conteos
  por modelo legítimos y NO se tocan).
  **Fix aplicado**: se conserva la última insertada (rowid max, snapshot más
  reciente) y se borran las anteriores; `sessions.cost` se recalcula como la
  suma de las filas que quedan. 137 filas borradas, 89 sesiones corregidas,
  total histórico $4.640,79 → $4.465,15 (−3,8%). Backup:
  `db_backups/session_history_pre_dedupe_20261027_124234.db`.
  **Invariante post-fix** (verificar siempre): `SUM(sessions.cost) ==
  SUM(model_usage.cost)`.

## Antigravity CLI (`agy`, fuente `antigravity`, 2026-12-02)

- **Modelo pull desde capw** (no lo lee `--capture-all`): cron `2-59/5` →
  `collectors/antigravity/agy_collect.py` ejecuta `agy_export.py` en cada host de
  `~/.config/session-stats/antigravity-hosts` (`local` o alias SSH con key; el script
  va por stdin, no se instala nada remoto) y deja `session-delta-agy-<host>-*.json.gz`
  en `~/incoming`. Lo ingiere `merge_central/ingest.py` (versionado acá desde el
  2026-12-02; el cron lo corre por el symlink `/home/capw/scripts/merge_central/ingest.py`,
  donde queda `ingest.log`): acepta fuente `antigravity` con prefijo `antigravity_` y cualquier host
  que cumpla `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`.
- **Estado** del colector en `~/.local/state/session-stats/antigravity-state.json`
  (`mtime_key` por conversación). Log: `agy_collect.log` (se borra a las 0:00).
- **Agregar un VPS**: alias en `~/.ssh/config` que funcione con `BatchMode=yes`,
  `python3` ≥ 3.8 en el host, una línea en el archivo de hosts y backfill con
  `agy_collect.py --hosts <alias> --all`. Un host caído solo deja una línea de error
  por corrida: sacarlo del archivo cuando se da de baja.
- **Protobuf** (`gen_metadata.data`, sin `.proto`): 1→19 modelo; 1→4 uso
  (2 input sin caché, 3 output **con** thinking, 5 cache_read, 9 reasoning,
  10 respuesta visible; 4 cache_write nunca apareció); 1→20 pares clave/valor:
  dedupe por `request_id` (el orden varía). Inicio = mínimo de `steps.metadata` 1→1.
- **Semántica** (`SOURCE_CACHE_SEMANTICS`): `input_includes_cache_read=False`,
  `cache_write_billable=False`. `output` = campo 3; `reasoning` se guarda aparte y
  `calculate_cost` no lo cobra de nuevo. **No** sumar 3 + 9 (doble conteo).
- **Precio**: `gemini-4-neon` en `model_costs.json` (2 / 10 / 0,1 por M) es una
  estimación (`cost_source=estimated`); corregir ahí si se publica el precio real.
- **Riesgo**: un `agy update` puede cambiar el esquema. El exportador advierte
  campos de uso nuevos, filas no decodificables y `output < reasoning`; esas
  advertencias aparecen en `agy_collect.log` con el host adelante.
- El exportador nunca abre la `.db` original: copia `.db` + `-wal` a un temporal
  (abrirla aunque sea `mode=ro` crea `-wal`/`-shm` junto al original).

## Dependencias de devop (reemplazo previsto)

Devop (alias SSH `devop`, usuario `dev0p`) se va a reemplazar por otro server; el plan de
recreación está en el repo docsvps: `docs/devop-rebuild/REBUILD.md` (§0, §4 y §5). De devop
dependen dos capturas:

- **OpenCode/ZCode → oc-export (push desde devop)**: `~/scripts/oc-export/run_export.sh`
  corre allá por cron cada 5 min, pide a capw por SSH los IDs ya ingeridos, exporta el delta y
  lo deja por `scp` en `capw:incoming/session-delta-dev0p-*.json.gz`. La etiqueta `dev0p` está
  fija en `extract.py` (no depende del hostname). Versionado en `collectors/oc-export/` desde
  el 2026-12-02 (README con cron y requisitos); se instala con
  `collectors/oc-export/deploy.sh [host]`, que copia también la lib (`session-stats` y
  `stats_common.py` de la raíz) y compara sha256. **Al cambiar la lib, volver a correr
  `deploy.sh`**: en el host queda una copia, no un clone. Necesita que `ssh capw` funcione
  con `BatchMode` desde el server nuevo.
- **Antigravity CLI → colector (pull desde capw)**: en el server no se instala nada para la
  captura; capw lo lee con el alias de la línea `devop` de
  `~/.config/session-stats/antigravity-hosts`. Si el server nuevo conserva el alias `devop`,
  no hay que tocar nada; si cambia, cambiar esa línea y hacer el backfill con
  `agy_collect.py --hosts <alias> --all`. Re-ingerir lo ya cargado no duplica (IDs UUID +
  upsert MAX).
- **Al migrar**: aceptar una vez la host key nueva desde capw (`ssh devop true`; el cron usa
  `BatchMode`) y verificar con `agy_collect.py --hosts devop --dry-run` y con `ingest.log`
  (`ok session-delta-dev0p-…`). Si devop se da de baja sin reemplazo, sacar su línea del
  archivo de hosts (si no, deja una línea de error cada 5 min en `agy_collect.log`).
