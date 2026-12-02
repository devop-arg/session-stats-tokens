# oc-export — uso de OpenCode y ZCode de devop hacia session-stats

Corre en devop (usuario `dev0p`) y manda a capw lo que gastaron allí opencode y ZCode.
Va por push: devop sube los deltas a `capw:incoming/` y `merge_central/ingest.py` los
ingiere en capw. Es la contraparte del colector de Antigravity, que va por pull
(`collectors/antigravity/`).

## Archivos

| Archivo | Qué hace |
|---|---|
| `run_export.sh` | Entrada del cron. Reintenta lo que quedó en `outbox/`, pide a capw por SSH los IDs que ya tiene (de `opencode.db` y de la DB de ZCode), corre `extract.py`, comprime y hace `scp` a `capw:incoming/session-delta-dev0p-<fecha>.json.gz`. Si el envío falla, deja el archivo en `outbox/` y no adelanta el estado. |
| `extract.py` | Lee las sesiones de opencode y ZCode del host con la lib de session-stats y arma el delta (solo tokens por modelo; capw pone los precios). Saltea lo que ya está en capw y lo que no cambió desde `state.json`. |
| `deploy.sh` | Instala o actualiza en el host: copia los dos scripts y la lib, sin tocar el estado, y compara sha256. |

En el host, `~/scripts/oc-export/` tiene además:

- `lib/session-stats` y `lib/stats_common.py`: la lib, copiada de la raíz de este repo.
  `extract.py` exige que exista `_build_session_entry`.
- `state.json`: `{id: time_updated}` de lo ya enviado. No se versiona.
- `outbox/`: deltas pendientes de envío.
- `export.log`: un cron diario lo borra a las 00:00.

## Instalar o actualizar (desde capw)

```bash
cd /home/capw/scripts/session-stats
collectors/oc-export/deploy.sh            # host por defecto: devop
```

Correrlo desde un árbol commiteado. Si el minuto es múltiplo de 5 no hace nada, porque
el cron puede estar corriendo. Al final imprime `OK: … coincide con el repo` o la
diferencia.

En un server nuevo, además:

- crontab del usuario:
  ```
  */5 * * * * /home/dev0p/scripts/oc-export/run_export.sh >> /home/dev0p/scripts/oc-export/export.log 2>&1
  0 0 * * * rm -f /home/dev0p/scripts/oc-export/export.log
  ```
- alias `capw` en el `~/.ssh/config` del host, con una key autorizada en capw
  (`ssh -o BatchMode=yes capw true` tiene que andar sin contraseña);
- `sqlite3` en capw (las consultas de IDs corren allí).

`run_export.sh` usa `BASE=/home/dev0p/scripts/oc-export` y `extract.py` etiqueta los
deltas con `"host": "dev0p"`. Con otro usuario o si se quiere otra etiqueta, cambiar
esas dos líneas. La etiqueta queda en la DB como origen de las sesiones.

## Verificar

- En el host: `tail ~/scripts/oc-export/export.log` muestra `sent session-delta-dev0p-…`
  o `delta-vacio`, y `ls ~/scripts/oc-export/outbox` queda vacío.
- En capw: `tail /home/capw/scripts/merge_central/ingest.log` muestra
  `ok session-delta-dev0p-…`.

Antes de cambiar la lib, se puede comparar en el host la exportación completa vieja y
la nueva con un estado vacío (`--state` con `{}`, salidas en `/tmp`). Así se probó el
2026-12-02 al pasar la lib del 2026-10-27 a la del repo: dieron las mismas 217
sesiones y el mismo estado.
