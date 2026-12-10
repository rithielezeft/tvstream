#!/usr/bin/env bash
# Instala o site tv.zeferius.com.br na porta 7878 como um servico proprio (systemd).
# Nao altera, para nem reinicia nenhum outro servico. Rode na raiz do repositorio:
#   bash deploy/install.sh            (usa 7878)
#   PORT=7879 bash deploy/install.sh  (outra porta, se a 7878 estiver ocupada)
set -euo pipefail

PORT="${PORT:-7878}"
SERVICE="tvzeferius"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SITE="$ROOT/site"

[ -d "$SITE" ] || { echo "Pasta site/ nao encontrada em $ROOT"; exit 1; }
command -v python3 >/dev/null || { echo "python3 nao encontrado (sudo apt install python3)"; exit 1; }

echo "== Verificando a porta $PORT =="
in_use() { ss -ltn 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]$1\$"; }
if in_use "$PORT"; then
  if systemctl is-active --quiet "$SERVICE" 2>/dev/null; then
    echo "A porta $PORT e usada pelo proprio $SERVICE (reinstalacao/atualizacao). Seguindo."
  else
    echo "ERRO: a porta $PORT ja esta em uso por outro programa:"
    ss -ltnp 2>/dev/null | grep -E "[:.]$PORT\s" || true
    echo "Nada foi alterado. Rode de novo com outra porta, ex.: PORT=7879 bash deploy/install.sh"
    exit 2
  fi
else
  echo "Porta $PORT livre."
fi

echo "== Criando servico $SERVICE =="
USER_NAME="$(id -un)"
sudo tee "/etc/systemd/system/$SERVICE.service" >/dev/null <<UNIT
[Unit]
Description=Zeferius TV - site (porta $PORT)
After=network.target

[Service]
User=$USER_NAME
WorkingDirectory=$SITE
ExecStart=/usr/bin/python3 -m http.server $PORT --bind 0.0.0.0 --directory $SITE
Restart=on-failure
NoNewPrivileges=true
ProtectSystem=full
ProtectHome=read-only

[Install]
WantedBy=multi-user.target
UNIT

sudo systemctl daemon-reload
sudo systemctl enable "$SERVICE" >/dev/null
sudo systemctl restart "$SERVICE"   # reinicia somente este servico
sleep 1

if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/"; then
  echo "OK: site no ar em http://127.0.0.1:$PORT/  (servico: $SERVICE)"
  echo "Aponte seu proxy/tunel de tv.zeferius.com.br para http://127.0.0.1:$PORT"
else
  echo "O servico subiu mas nao respondeu. Veja: journalctl -u $SERVICE -n 30"; exit 3
fi
