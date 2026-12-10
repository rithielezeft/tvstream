# Zeferius TV

- `tv/`  app Samsung Tizen (.wgt) — abrir no Tizen Studio e empacotar com seu certificado Samsung.
- `site/` site estatico (cliente, revenda, admin) para tv.zeferius.com.br. Backend: Supabase (projeto apptv).
- `deploy/install.sh` instala o site na Raspberry como servico `tvzeferius` na porta 7878, sem tocar em outros servicos.

## Raspberry
    git clone https://github.com/rithielezeft/tvstream.git ~/websites/tvzeferius.com.br
    cd ~/websites/tvzeferius.com.br && bash deploy/install.sh
    # atualizar depois: git pull && bash deploy/install.sh

Suporte WhatsApp: +55 32 99910-3556
