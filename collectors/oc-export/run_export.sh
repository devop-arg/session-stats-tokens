#!/usr/bin/env bash
# Exporta el delta de dev0p a la bandeja de capw.
# Reintenta archivos que quedaron pendientes en outbox/ y no promueve el estado
# si el envio falla (se reintenta en el proximo ciclo).
# Versionado en session-stats (collectors/oc-export/); instalar con deploy.sh.
set -euo pipefail

exec 9>>/tmp/.oc-export.lock; flock -n 9 || exit 0

BASE=/home/dev0p/scripts/oc-export
OUT=$BASE/outbox
D=/tmp/session-delta-dev0p.json
IDS=/tmp/capw_ids.txt.$$
ZIDS=/tmp/capw_zcode_ids.txt.$$
ST=$BASE/state.json
STP=/tmp/state.pending.$$.json
mkdir -p "$OUT"
trap 'rm -f "$D" "$D.gz" "$IDS" "$ZIDS" "$STP"' EXIT

send() {  # $1 = archivo .gz, $2 = nombre remoto; devuelve 0 si capw lo recibio
  local f=$1 remote=$2 i
  for i in 1 2 3; do
    if scp -q -o BatchMode=yes -o ConnectTimeout=15 "$f" "capw:incoming/$remote"; then
      return 0
    fi
    sleep 5
  done
  return 1
}

# 1) Reintentar pendientes de ciclos anteriores.
for f in "$OUT"/*.json.gz; do
  [ -e "$f" ] || continue
  if send "$f" "$(basename "$f")"; then rm -f "$f"; else echo "retry-fail $(basename "$f")"; fi
done

# 2) Traer IDs de la opencode.db de capw (referencia estructural).
ssh -o BatchMode=yes -o ConnectTimeout=15 capw \
  "sqlite3 /home/capw/.local/share/opencode/opencode.db 'SELECT id FROM session_v2;'" \
  > "$IDS" || { echo "ssh-fail"; exit 1; }
[ -s "$IDS" ] || { echo "capw-ids-vacio"; exit 1; }

# IDs de zcode de capw (si no existe la DB, se sigue con lista vacía)
ssh -o BatchMode=yes -o ConnectTimeout=15 capw \
  "sqlite3 -readonly /home/capw/.zcode/cli/db/db.sqlite 'SELECT session_id FROM model_usage WHERE input_tokens+output_tokens>0 GROUP BY 1;'" \
  > "$ZIDS" 2>/dev/null || : > "$ZIDS"

# 3) Generar delta y estado pendiente.
python3 "$BASE/extract.py" --capw-ids "$IDS" --capw-zcode-ids "$ZIDS" \
  --state "$ST" --state-out "$STP" --out "$D"

if [ ! -s "$D" ]; then
  echo "delta-vacio"
  exit 0
fi

gzip -f "$D"
NAME="session-delta-dev0p-$(date +%Y%m%d-%H%M%S).json.gz"

# 4) Enviar. Si falla, queda en outbox y el estado NO se promueve.
if send "$D.gz" "$NAME"; then
  mv -f "$STP" "$ST"
  echo "sent $NAME"
else
  mv -f "$D.gz" "$OUT/$NAME"
  echo "queued $NAME"
  exit 0
fi
