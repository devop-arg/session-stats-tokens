#!/usr/bin/env bash
# Instala oc-export en un host (por defecto devop) desde este repo.
# Copia extract.py y run_export.sh, y la lib (session-stats y stats_common.py
# de la raíz del repo) a ~/scripts/oc-export/lib/. No toca state.json, outbox/
# ni export.log. Después compara sha256 entre el repo y el host.
# El crontab del host no se toca: ver README.md.
set -euo pipefail

HOST=${1:-devop}
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
DEST=scripts/oc-export   # relativo al home del host

m=$(date +%M); m=${m#0}
if (( m % 5 == 0 )); then
  echo "minuto múltiplo de 5: el cron de oc-export puede estar corriendo; reintentar en un minuto" >&2
  exit 1
fi

ssh -o BatchMode=yes "$HOST" "mkdir -p $DEST/lib $DEST/outbox"
rsync -a "$HERE/extract.py" "$HERE/run_export.sh" "$HOST:$DEST/"
rsync -a "$REPO/session-stats" "$REPO/stats_common.py" "$HOST:$DEST/lib/"

local_sums=$(cd "$HERE" && sha256sum extract.py run_export.sh; cd "$REPO" && sha256sum session-stats stats_common.py)
remote_sums=$(ssh -o BatchMode=yes "$HOST" "cd $DEST && sha256sum extract.py run_export.sh && cd lib && sha256sum session-stats stats_common.py")
if [ "$local_sums" = "$remote_sums" ]; then
  echo "OK: $HOST:~/$DEST coincide con el repo"
  echo "$remote_sums"
else
  echo "DIFERENCIA entre repo y $HOST:" >&2
  diff <(echo "$local_sums") <(echo "$remote_sums") >&2 || true
  exit 1
fi
