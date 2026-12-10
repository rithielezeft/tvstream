#!/usr/bin/env bash
# Zeferius TV - publica tv.zeferius.com.br no nginx com HTTPS (Let's Encrypt).
# Mexe SOMENTE no site tv.zeferius.com.br. Outros sites do nginx continuam como estao:
#   - cria um arquivo novo so para este dominio
#   - testa a configuracao (nginx -t) antes; se falhar, apaga o arquivo novo e nao recarrega
#   - usa "reload" (sem derrubar conexoes), nunca "restart"
# Uso: bash deploy/https.sh            (porta lida de /etc/tvzeferius.env)
set -uo pipefail

DOMAIN="${DOMAIN:-tv.zeferius.com.br}"
PORT="${PORT:-$(sudo sed -n 's/^PORT=//p' /etc/tvzeferius.env 2>/dev/null | head -1)}"
PORT="${PORT:-7878}"
NAME="tvzeferius.com.br"

say()  { printf '\n== %s ==\n' "$*"; }
fail() { printf '\nERRO: %s\n' "$*"; exit 1; }

say "Conferindo quem usa as portas 80 e 443"
owner() { sudo ss -ltnpH "( sport = :$1 )" 2>/dev/null | grep -o 'users:(("[^"]*' | head -1 | sed 's/users:(("//'; }
P80="$(owner 80)"; P443="$(owner 443)"
echo "porta 80:  ${P80:-livre}"
echo "porta 443: ${P443:-livre}"
for p in "$P80" "$P443"; do
  if [ -n "$p" ] && [ "$p" != "nginx" ]; then
    fail "as portas 80/443 sao do programa '$p', nao do nginx. Nao vou mexer nele.
Me mande esta saida que eu passo a configuracao para o '$p'."
  fi
done

if ! command -v nginx >/dev/null; then
  say "Instalando nginx (as portas 80 e 443 estao livres)"
  sudo apt-get update -qq && sudo apt-get install -y -qq nginx || fail "nao consegui instalar o nginx"
fi
sudo systemctl enable --now nginx >/dev/null 2>&1 || true

say "Conferindo se $DOMAIN ja esta configurado em outro arquivo"
OTHER="$(sudo grep -rlE "server_name[^;]*\b${DOMAIN//./\\.}\b" /etc/nginx 2>/dev/null | grep -v "/$NAME\$" | grep -v "/tvzeferius.conf\$" || true)"
if [ -n "$OTHER" ]; then
  echo "O dominio ja aparece em: $OTHER"
  fail "nao vou criar um segundo bloco para o mesmo dominio. Me mande esse arquivo para eu ajustar."
fi

say "Criando o site $DOMAIN -> 127.0.0.1:$PORT"
if [ -d /etc/nginx/sites-available ] && [ -d /etc/nginx/sites-enabled ]; then
  CONF="/etc/nginx/sites-available/$NAME"; LINK="/etc/nginx/sites-enabled/$NAME"
else
  CONF="/etc/nginx/conf.d/tvzeferius.conf"; LINK=""
fi
NEW=0; [ -f "$CONF" ] || NEW=1
BACKUP=""; [ -f "$CONF" ] && { BACKUP="$(mktemp)"; sudo cp "$CONF" "$BACKUP"; }

# Se o certbot ja colocou o HTTPS neste arquivo antes, nao sobrescreve (so confere a porta)
if [ -f "$CONF" ] && sudo grep -q "managed by Certbot" "$CONF"; then
  sudo sed -i -E "s#proxy_pass http://127\.0\.0\.1:[0-9]+;#proxy_pass http://127.0.0.1:$PORT;#" "$CONF"
else
  sudo tee "$CONF" >/dev/null <<NGX
# Zeferius TV - criado por deploy/https.sh
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;

    client_max_body_size 1m;

    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 60s;
    }
}
NGX
fi
[ -n "$LINK" ] && sudo ln -sf "$CONF" "$LINK"

if ! sudo nginx -t 2>&1; then
  echo "A configuracao nao passou no teste. Desfazendo so o que eu criei; os outros sites nao foram tocados."
  if [ "$NEW" = 1 ]; then sudo rm -f "$CONF"; [ -n "$LINK" ] && sudo rm -f "$LINK"; else sudo cp "$BACKUP" "$CONF"; fi
  fail "nginx -t falhou (veja as linhas acima)"
fi
sudo systemctl reload nginx || fail "nao consegui recarregar o nginx"
echo "OK: http://$DOMAIN -> 127.0.0.1:$PORT"

say "Conferindo o DNS de $DOMAIN"
DNS_IP="$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}')"
MY_IP="$(curl -fsS4 --max-time 8 https://api.ipify.org 2>/dev/null || true)"
echo "DNS aponta para: ${DNS_IP:-nada}"
echo "IP publico desta Raspberry: ${MY_IP:-desconhecido}"
if [ -z "$DNS_IP" ]; then
  fail "$DOMAIN ainda nao aponta para lugar nenhum. Crie no seu DNS um registro A: tv -> ${MY_IP:-IP publico da Raspberry}
e rode este comando de novo depois de alguns minutos."
fi
[ -n "$MY_IP" ] && [ "$DNS_IP" != "$MY_IP" ] && echo "Aviso: o DNS aponta para outro IP (normal se usa proxy da Cloudflare). Vou tentar mesmo assim."

say "Gerando o certificado HTTPS (Let's Encrypt)"
if ! command -v certbot >/dev/null || ! dpkg -s python3-certbot-nginx >/dev/null 2>&1; then
  sudo apt-get update -qq && sudo apt-get install -y -qq certbot python3-certbot-nginx || fail "nao consegui instalar o certbot"
fi
EMAIL_OPT="--register-unsafely-without-email"
if [ -t 0 ] && ! sudo test -d /etc/letsencrypt/accounts; then
  read -rp "E-mail para avisos do certificado (Enter para pular): " EMAIL
  [ -n "${EMAIL:-}" ] && EMAIL_OPT="-m $EMAIL"
fi
# --nginx edita so o bloco deste dominio; --redirect manda http para https
if sudo certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos $EMAIL_OPT --redirect --keep-until-expiring; then
  echo "OK: https://$DOMAIN com certificado. A renovacao e automatica."
else
  fail "o certbot nao conseguiu validar o dominio. Confira se as portas 80 e 443 do roteador estao
redirecionadas para esta Raspberry e se o DNS aponta para ${MY_IP:-o IP publico}."
fi

say "Teste final"
curl -fsS --max-time 10 "https://$DOMAIN/api/health" && echo && echo "Tudo certo: https://$DOMAIN"
