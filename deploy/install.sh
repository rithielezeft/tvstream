#!/usr/bin/env bash
# Zeferius TV - instalador para a Raspberry.
# Cria UM servico proprio (tvzeferius) na porta 7878. Nao para, nao reinicia e nao
# altera nenhum outro servico, proxy ou container que ja esteja rodando.
#
# Uso, na pasta do repositorio:
#   bash deploy/install.sh              # porta 7878
#   PORT=7879 bash deploy/install.sh    # se a 7878 estiver ocupada
#   Atualizar depois:  git pull && bash deploy/install.sh
set -euo pipefail

PORT="${PORT:-7878}"
SERVICE="tvzeferius"
ENV_FILE="/etc/$SERVICE.env"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
USER_NAME="$(id -un)"

say() { printf '\n== %s ==\n' "$*"; }

[ -f "$ROOT/server/server.py" ] && [ -d "$ROOT/site" ] || { echo "Rode dentro da pasta do repositorio tvstream."; exit 1; }
command -v python3 >/dev/null || { echo "python3 nao encontrado. Instale com: sudo apt install -y python3"; exit 1; }
python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 7) else 1)' || { echo "Precisa de Python 3.7 ou mais novo."; exit 1; }

say "Verificando a porta $PORT"
port_in_use() { ss -ltnH 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]$1\$"; }
OWN_PORT=""
if [ -f "$ENV_FILE" ]; then OWN_PORT="$(sudo sed -n 's/^PORT=//p' "$ENV_FILE" | head -1)"; fi
if port_in_use "$PORT"; then
  if systemctl is-active --quiet "$SERVICE" && [ "$OWN_PORT" = "$PORT" ]; then
    echo "A porta $PORT ja e do proprio $SERVICE (atualizacao). Seguindo."
  else
    echo "ERRO: a porta $PORT ja esta em uso por outro programa:"
    sudo ss -ltnp 2>/dev/null | grep -E "[:.]$PORT[[:space:]]" || true
    echo "Nada foi alterado. Escolha outra porta, ex.: PORT=7879 bash deploy/install.sh"
    exit 2
  fi
else
  echo "Porta $PORT livre."
fi

say "Configuracao ($ENV_FILE)"
KEY=""
if [ -f "$ENV_FILE" ]; then KEY="$(sudo sed -n 's/^SUPABASE_SERVICE_KEY=//p' "$ENV_FILE" | head -1)"; fi
if [ -z "$KEY" ] && [ -t 0 ]; then
  echo "Cole a chave SECRETA do Supabase (Project Settings > API Keys > Secret key, comeca com sb_secret_)."
  echo "Ela fica so nesta Raspberry. Enter vazio = instalar sem recarga de ZF por enquanto."
  read -rsp "Chave: " KEY; echo
fi
ADMIN_PATH=""
if [ -f "$ENV_FILE" ]; then ADMIN_PATH="$(sudo sed -n 's/^ADMIN_PATH=//p' "$ENV_FILE" | head -1)"; fi
if [ -z "$ADMIN_PATH" ]; then   # endereco secreto do painel de admin, unico desta Raspberry
  ADMIN_PATH="gestao-$(python3 -c 'import secrets,string; print("".join(secrets.choice(string.ascii_lowercase + string.digits) for _ in range(16)))')"
fi
TMP="$(mktemp)"
cat > "$TMP" <<CFG
PORT=$PORT
BIND=0.0.0.0
SUPABASE_URL=https://weefutaeycaisplowyzt.supabase.co
SUPABASE_SERVICE_KEY=$KEY
PUBLIC_URL=https://tv.zeferius.com.br
ADMIN_PATH=$ADMIN_PATH
CFG
sudo install -m 600 -o root -g root "$TMP" "$ENV_FILE"
rm -f "$TMP"
[ -n "$KEY" ] && echo "Chave salva." || echo "Sem chave: o site sobe, a recarga de ZF fica desligada ate voce rodar de novo."

say "Servico $SERVICE"
sudo tee "/etc/systemd/system/$SERVICE.service" >/dev/null <<UNIT
[Unit]
Description=Zeferius TV - site e recarga ZF (porta $PORT)
After=network-online.target
Wants=network-online.target

[Service]
User=$USER_NAME
WorkingDirectory=$ROOT
EnvironmentFile=$ENV_FILE
ExecStart=/usr/bin/env python3 $ROOT/server/server.py
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=full
PrivateTmp=true
MemoryMax=150M
CPUQuota=50%

[Install]
WantedBy=multi-user.target
UNIT

sudo systemctl daemon-reload
sudo systemctl enable "$SERVICE" >/dev/null 2>&1
sudo systemctl restart "$SERVICE"     # somente este servico

for i in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then break; fi
  sleep 1
done
if curl -fsS "http://127.0.0.1:$PORT/api/health"; then
  echo
  say "Pronto"
  echo "Site:      http://127.0.0.1:$PORT/"
  echo "Logs:      journalctl -u $SERVICE -f"
  echo "Painel ADMIN (guarde, nao divulgue): https://tv.zeferius.com.br/$ADMIN_PATH"
  echo "  (para ver de novo: sudo grep ADMIN_PATH $ENV_FILE)"
  echo "Dominio:   aponte tv.zeferius.com.br (HTTPS) para http://127.0.0.1:$PORT no seu proxy/tunel atual."
  echo "Webhook:   https://tv.zeferius.com.br/api/webhook/infinitepay (ja enviado automaticamente em cada cobranca)."
else
  echo "O servico nao respondeu. Veja: journalctl -u $SERVICE -n 50"
  exit 3
fi
