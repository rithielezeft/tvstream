/* Configuração do app. A chave abaixo é a chave PÚBLICA (publishable) do Supabase:
 * ela pode ficar no app, porque todo acesso passa pelas funções com regras do banco. */
var CONFIG = {
    APP_NAME: 'Zeferius TV',
    APP_VERSION: '2.0.0',
    SUPABASE_URL: 'https://weefutaeycaisplowyzt.supabase.co',
    SUPABASE_KEY: 'sb_publishable_t7U3ujmIE6Gpft81ntIsYA_VxyE8RGQ',
    // Mostrado na TV se o servidor ainda não tiver o site configurado no painel admin
    SITE_URL_FALLBACK: 'tv.zeferius.com.br',
    SUPPORT_WHATSAPP: '+55 32 99910-3556',
    // Enquanto a TV espera o cliente enviar a playlist, consulta o servidor a cada X ms
    POLL_INTERVAL: 15000,
    HTTP_TIMEOUT: 30000
};
