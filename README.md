# Zeferius TV

Player para TV Samsung (Tizen) + site tv.zeferius.com.br + recarga de ZF com InfinitePay.

| Pasta | O que é |
|---|---|
| `tv/` | App Samsung Tizen (.wgt). Suporte WhatsApp em `tv/js/config.js`. |
| `site/` | Site do cliente (`index.html`), revenda (`revenda.html`) e painel de admin (servido só num endereço secreto). |
| `server/server.py` | Servidor da Raspberry: entrega o site e faz a recarga de ZF/assinatura com InfinitePay. Só Python 3, nada para instalar. |
| `deploy/install.sh` | Instala tudo na Raspberry como o serviço `tvzeferius` na porta 7878, sem mexer em outros serviços. |
| `store/` | Imagens para o Seller Office (logo e fundo 1920×1080, ícone 512×423, 4 prints 1920×1080). |

Backend: Supabase, projeto **apptv** (`weefutaeycaisplowyzt`).

## O que o app puxa do provedor

- **Menus:** as categorias do provedor (TV ao Vivo, Filmes, Séries).
- **Filmes:** capa, fundo, sinopse, ano, gênero, duração, nota, direção e elenco, com os botões Assistir / Continuar / Do início.
- **Séries:** capa, fundo, sinopse, gênero, nota, elenco, temporadas e episódios com miniatura e duração.
- **Canais:** logo e programação (agora / depois, com barra de progresso).
- Lista M3U de provedor (link `get.php?username=…&password=…`) é aberta pela API do próprio provedor: carrega mais rápido e vem com tudo acima. Se a API não responder, a lista é lida normalmente.
- Lista M3U comum: capa e logo pelo `tvg-logo`; sinopse e programação quando os links seguem o padrão `/movie/usuário/senha/ID`.

## ZF (moeda virtual)

- **1 ZF = 1 ano** de assinatura para 1 TV.
- **Revenda** se cadastra sozinha em `revenda.html` (sem aprovação) e compra **pacotes de 10, 20, 50, 100 ou 1000 ZF**. Os ZF entram no saldo quando o pagamento é aprovado.
- **Cliente final** pode assinar 1 ano direto em `index.html` (compra 1 ZF e ele é gasto na hora na própria TV).
- **Admin** dá ZF sem custo em Admin → Revendas → **ZF ±** (vale também para a própria conta de admin). Ativar TV como admin não gasta ZF.
- Preços: Admin → Configurações (assinatura anual do cliente e o preço de cada pacote de ZF; preço 0 esconde o pacote).
- Admin pode **suspender** uma revenda (e reativar depois) em Admin → Revendas.

## Instalar na Raspberry

```bash
cd ~/websites/tvzeferius.com.br
git clone https://github.com/rithielezeft/tvstream.git .     # pasta vazia
bash deploy/install.sh
```

O instalador:
1. Verifica se a porta 7878 está livre. Se estiver em uso por outro programa, para sem alterar nada (use `PORT=7879 bash deploy/install.sh`).
2. Pede a **chave secreta do Supabase** (Supabase → Project Settings → API Keys → Secret key, `sb_secret_...`) e guarda só em `/etc/tvzeferius.env` (permissão 600). Enter vazio instala sem a recarga.
3. Cria e inicia só o serviço `tvzeferius` (limitado a 150 MB de RAM e 50% de CPU).

Depois, aponte `https://tv.zeferius.com.br` para `http://127.0.0.1:7878` no proxy/túnel que você já usa (nginx, Caddy, Cloudflare Tunnel…). **O site precisa estar em HTTPS** para a InfinitePay chamar o webhook.

Atualizar: `git pull && bash deploy/install.sh` · Logs: `journalctl -u tvzeferius -f` · Teste: `curl localhost:7878/api/health`

## Formas de pagamento (InfinitePay e/ou Mercado Pago)

Admin → Configurações. Cada forma preenchida fica ativa; com as duas, o cliente escolhe o botão na hora de pagar.

**InfinitePay:** preencha a InfiniteTag (sem o `$`). Cada cobrança já envia o webhook `https://tv.zeferius.com.br/api/webhook/infinitepay`, e o servidor confere o pagamento na InfinitePay antes de creditar.

**Mercado Pago (Checkout Pro: Pix, cartão, boleto):**
1. mercadopago.com.br/developers/panel/app → crie uma aplicação (produto **Checkout Pro**).
2. Em **Credenciais de produção**, copie o **Access Token** (`APP_USR-…`) e cole no admin.
3. Opcional, mais segurança: em **Webhooks** da aplicação, cadastre `https://tv.zeferius.com.br/api/webhook/mercadopago` (evento *Pagamentos*) e cole a **assinatura secreta** no admin.
   Mesmo sem isso, cada cobrança já informa o webhook e o servidor confirma consultando o pagamento no Mercado Pago com o seu token.

O token fica só no banco (somente o admin lê) e no servidor da Raspberry; nunca vai para o navegador do cliente.

## Painel de admin (endereço secreto)

O painel não fica em `/admin.html` (esse endereço dá 404). Na instalação, cada Raspberry gera um endereço aleatório, por exemplo `https://tv.zeferius.com.br/gestao-k3j9x...`, mostrado no fim do instalador.
Para ver de novo: `sudo grep ADMIN_PATH /etc/tvzeferius.env`.
Quem é admin e entra por `revenda.html` é levado para lá automaticamente (o endereço só é entregue pelo banco a contas admin).
O nome secreto é uma camada a mais: a proteção real é o login + as permissões do banco, que bloqueiam qualquer ação de admin para quem não é admin.

## Primeiro admin

1. Cadastre-se em `revenda.html`.
2. No Supabase (SQL editor): `update public.profiles set role = 'admin' where email = 'seu@email';`
3. Em Supabase → Authentication → URL Configuration, coloque `https://tv.zeferius.com.br` como Site URL.

## Publicar na Samsung

1. Tizen Studio → importe a pasta `tv/` como projeto Web (perfil TV-Samsung).
2. Crie o certificado Samsung (Certificate Manager → Samsung → TV, com o seu DUID e o certificado de **distribuidor**).
3. Build Signed Package → gera `ZeferiusTV.wgt`.
4. Seller Office → Criar aplicativo: nome `Zeferius TV`, tipo **Aplicativo Web Tizen (pacote wgt)**, idioma Português.
5. Envie o `.wgt` e as imagens da pasta `store/`. A Samsung também pede uma descrição da interface (PPTX) com as telas e as teclas do controle.

Suporte WhatsApp: +55 32 99910-3556
