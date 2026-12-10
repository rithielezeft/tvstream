#!/usr/bin/env bash
# Zeferius TV - instalacao em um comando na Raspberry:
#   bash -c "$(curl -fsSL https://raw.githubusercontent.com/rithielezeft/tvstream/main/deploy/bootstrap.sh)"
# Baixa (ou atualiza) o sistema em ~/websites/tvzeferius.com.br e roda o instalador.
# Nao apaga nada: se a pasta ja tiver outros arquivos, usa a subpasta tvstream/.
set -euo pipefail

diag() {
  echo
  echo "=================== DIAGNOSTICO (me mande esta parte) ==================="
  echo "-- servico:";  systemctl status tvzeferius --no-pager 2>&1 | head -12 || true
  echo "-- logs:";     journalctl -u tvzeferius -n 25 --no-pager 2>&1 || true
  echo "-- portas:";   sudo ss -ltnp 2>/dev/null | grep -E ':(80|443|7878|7879) ' || true
  echo "-- local:";    curl -sS --max-time 5 http://127.0.0.1:${PORT:-7878}/api/health 2>&1 || true
  echo "-- nginx:";    (sudo nginx -t 2>&1 | tail -2) || echo "nginx nao instalado"
  echo "-- dns:";      getent ahostsv4 tv.zeferius.com.br | head -1 || echo "sem DNS"
  echo "========================================================================="
}
trap 'diag' ERR

REPO="https://github.com/rithielezeft/tvstream.git"
BASE="$HOME/websites/tvzeferius.com.br"

command -v git >/dev/null || { echo "Instalando git..."; sudo apt-get update -qq && sudo apt-get install -y -qq git; }
mkdir -p "$BASE"
cd "$BASE"

if [ -d .git ]; then DIR="$BASE"; git pull --ff-only
elif [ -d tvstream/.git ]; then DIR="$BASE/tvstream"; git -C tvstream pull --ff-only
elif [ -z "$(ls -A)" ]; then DIR="$BASE"; git clone "$REPO" .
else DIR="$BASE/tvstream"; git clone "$REPO" tvstream
fi
cd "$DIR"
echo "Sistema em: $DIR"

if ss -ltn 2>/dev/null | awk '{print $4}' | grep -Eq '[:.]7878$' && ! systemctl is-active --quiet tvzeferius; then
  echo ">> Porta 7878 ocupada por outro programa; usando 7879."
  export PORT=7879
fi
bash deploy/install.sh

# Publica o dominio no nginx com HTTPS (so o site tv.zeferius.com.br)
bash deploy/https.sh
