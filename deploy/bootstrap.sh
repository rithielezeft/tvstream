#!/usr/bin/env bash
# Zeferius TV - instalacao em um comando na Raspberry:
#   bash -c "$(curl -fsSL https://raw.githubusercontent.com/rithielezeft/tvstream/main/deploy/bootstrap.sh)"
# Baixa (ou atualiza) o sistema em ~/websites/tvzeferius.com.br e roda o instalador.
# Nao apaga nada: se a pasta ja tiver outros arquivos, usa a subpasta tvstream/.
set -euo pipefail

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
  PORT=7879 bash deploy/install.sh
else
  bash deploy/install.sh
fi

echo
echo "== Proxies/tuneis rodando nesta Raspberry =="
systemctl list-units --type=service --state=running --no-legend 2>/dev/null \
  | grep -Ei "nginx|caddy|apache|cloudflared|traefik|docker" || echo "(nenhum encontrado)"
