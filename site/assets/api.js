/* Cliente mínimo do Supabase (REST + Auth), sem dependências. */
var SB = {
    URL: 'https://weefutaeycaisplowyzt.supabase.co',
    KEY: 'sb_publishable_t7U3ujmIE6Gpft81ntIsYA_VxyE8RGQ',
    session: null,

    headers: function (auth) {
        var h = { 'apikey': SB.KEY, 'Content-Type': 'application/json' };
        if (auth && SB.session) { h['Authorization'] = 'Bearer ' + SB.session.access_token; }
        return h;
    },

    req: async function (method, path, body, opts) {
        opts = opts || {};
        if (opts.auth !== false) { await SB.ensureFresh(); }
        var h = SB.headers(opts.auth !== false);
        if (opts.prefer) { h['Prefer'] = opts.prefer; }
        var res = await fetch(SB.URL + path, { method: method, headers: h, body: body ? JSON.stringify(body) : undefined });
        var text = await res.text();
        var data = text ? JSON.parse(text) : null;
        if (!res.ok) {
            var msg = (data && (data.msg || data.message || data.error_description || data.error)) || ('Erro ' + res.status);
            throw new Error(msg);
        }
        return data;
    },

    rpc: function (fn, params) { return SB.req('POST', '/rest/v1/rpc/' + fn, params || {}); },
    // Funções que respondem { ok, error }: lança erro quando ok = false
    call: async function (fn, params) {
        var r = await SB.rpc(fn, params);
        if (r && r.ok === false) { throw new Error(r.error); }
        return r;
    },
    select: function (table, query) { return SB.req('GET', '/rest/v1/' + table + '?' + query); },
    update: function (table, query, values) { return SB.req('PATCH', '/rest/v1/' + table + '?' + query, values, { prefer: 'return=minimal' }); },
    remove: function (table, query) { return SB.req('DELETE', '/rest/v1/' + table + '?' + query); },

    // ---------- Auth ----------
    signUp: async function (email, password, meta) {
        return SB.req('POST', '/auth/v1/signup', { email: email, password: password, data: meta || {} }, { auth: false });
    },
    signIn: async function (email, password) {
        var s = await SB.req('POST', '/auth/v1/token?grant_type=password', { email: email, password: password }, { auth: false });
        SB.saveSession(s);
        return s;
    },
    signOut: function () {
        try { localStorage.removeItem('sb_session'); } catch (e) {}
        SB.session = null;
    },
    resetPassword: function (email) {
        return SB.req('POST', '/auth/v1/recover', { email: email }, { auth: false });
    },
    saveSession: function (s) {
        s.expires_at = s.expires_at || Math.floor(Date.now() / 1000) + (s.expires_in || 3600);
        SB.session = s;
        try { localStorage.setItem('sb_session', JSON.stringify(s)); } catch (e) {}
    },
    loadSession: function () {
        try { SB.session = JSON.parse(localStorage.getItem('sb_session')); } catch (e) { SB.session = null; }
        return SB.session;
    },
    ensureFresh: async function () {
        var s = SB.session;
        if (!s || !s.refresh_token) { return; }
        if (s.expires_at - 60 > Date.now() / 1000) { return; }
        try {
            var res = await fetch(SB.URL + '/auth/v1/token?grant_type=refresh_token', {
                method: 'POST', headers: SB.headers(false), body: JSON.stringify({ refresh_token: s.refresh_token })
            });
            if (!res.ok) { throw new Error('expired'); }
            SB.saveSession(await res.json());
        } catch (e) {
            SB.signOut();
            location.reload();
        }
    }
};

// ---------- Utilitários de página ----------
function $(s) { return document.querySelector(s); }
function $$(s, root) { return Array.prototype.slice.call((root || document).querySelectorAll(s)); }
function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
}
function fmtDate(iso) { return iso ? new Date(iso).toLocaleDateString('pt-BR') : '—'; }
function fmtDateTime(iso) { return iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—'; }
function normMac(v) {
    var h = String(v || '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
    return h.length === 12 ? h.match(/.{2}/g).join(':') : null;
}
function statusBadge(st) {
    var map = { trial: ['Teste', 'b-trial'], active: ['Ativo', 'b-active'], expired: ['Expirado', 'b-expired'], blocked: ['Bloqueado', 'b-blocked'] };
    var m = map[st] || [st, ''];
    return '<span class="badge ' + m[1] + '">' + m[0] + '</span>';
}
function deviceStatus(d) {
    var now = Date.now();
    if (d.blocked) { return 'blocked'; }
    if (d.subscription_ends_at && new Date(d.subscription_ends_at).getTime() > now) { return 'active'; }
    if (new Date(d.trial_ends_at).getTime() > now) { return 'trial'; }
    return 'expired';
}
function deviceExpires(d) {
    var t = d.trial_ends_at, s = d.subscription_ends_at;
    return s && new Date(s) > new Date(t) ? s : t;
}
var ERRORS = {
    invalid_mac: 'Endereço MAC inválido.',
    not_found: 'Dispositivo não encontrado. Abra o app na TV primeiro para registrá-lo.',
    wrong_key: 'Chave do dispositivo incorreta.',
    locked: 'Muitas tentativas erradas. Tente novamente em 30 minutos.',
    blocked: 'Este dispositivo está bloqueado.',
    too_many_playlists: 'Limite de 10 playlists por dispositivo.',
    name_required: 'Dê um nome para a playlist.',
    invalid_url: 'O link da lista deve começar com http:// ou https://',
    invalid_host: 'O servidor Xtream deve começar com http:// ou https://',
    credentials_required: 'Informe usuário e senha do Xtream.',
    forbidden: 'Você não tem permissão para isso.',
    no_credits: 'ZF insuficientes.',
    invalid_years: 'Quantidade de anos inválida.',
    invalid_amount: 'Quantidade inválida.',
    insufficient_or_not_found: 'Saldo insuficiente para remover ou revenda não encontrada.',
    invalid_qty: 'Quantidade de ZF inválida.',
    price_not_set: 'O preço ainda não foi definido pelo administrador.',
    payment_not_configured: 'Pagamento online ainda não configurado. Fale com o suporte.',
    payment_provider_error: 'Não foi possível abrir o pagamento agora. Tente novamente.',
    server_not_configured: 'Pagamento online indisponível no momento.',
    check_failed: 'Não foi possível confirmar o pagamento agora. Se pagou, ele será confirmado em instantes.',
    already_paid: 'Este pedido já foi pago.',
    invalid_provider: 'Forma de pagamento inválida.',
    invalid_package: 'Escolha um dos pacotes disponíveis.',
    amount_mismatch: 'O valor pago não confere com o pedido. Fale com o suporte.',
    'Invalid login credentials': 'E-mail ou senha incorretos.',
    'Email not confirmed': 'Confirme seu e-mail pelo link que enviamos antes de entrar.',
    'User already registered': 'Este e-mail já está cadastrado.'
};
// Pagamento InfinitePay (servidor da Raspberry)
async function apiPost(path, body) {
    var r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    var j = null; try { j = await r.json(); } catch (e) {}
    if (!r.ok || !j || j.ok === false) { throw new Error((j && j.error) || 'payment_provider_error'); }
    return j;
}
async function goCheckout(paymentId, provider) {
    var j = await apiPost('/api/checkout', { id: paymentId, provider: provider || 'infinitepay' });
    location.href = j.url;
}
var PROVIDER_LABEL = { infinitepay: 'InfinitePay', mercadopago: 'Mercado Pago' };
// Botões de pagamento conforme as formas ativas no admin
function renderPayButtons(box, providers, text, onPay) {
    providers = providers || [];
    if (!providers.length) { box.innerHTML = '<span class="muted small">Pagamento online ainda não disponível. Fale com o suporte.</span>'; return; }
    box.innerHTML = providers.map(function (p) {
        var label = providers.length > 1 ? text + ' com ' + PROVIDER_LABEL[p] : text;
        return '<button type="button" class="pay-btn pay-' + p + '" data-provider="' + p + '">' + esc(label) + '</button>';
    }).join(' ');
    $$('.pay-btn', box).forEach(function (b) {
        b.addEventListener('click', async function () {
            $$('.pay-btn', box).forEach(function (x) { x.disabled = true; });
            try { await onPay(b.dataset.provider); }
            finally { $$('.pay-btn', box).forEach(function (x) { x.disabled = false; }); }
        });
    });
}
// Ao voltar do checkout a InfinitePay acrescenta order_nsu, transaction_nsu e slug na URL
// Mercado Pago acrescenta payment_id/collection_id, status e external_reference
async function confirmReturn() {
    var q = new URLSearchParams(location.search);
    var mpId = q.get('payment_id') || q.get('collection_id');
    var body = null;
    if (q.get('order_nsu') && q.get('transaction_nsu')) {
        body = { provider: 'infinitepay', order_nsu: q.get('order_nsu'), transaction_nsu: q.get('transaction_nsu'), slug: q.get('slug') || q.get('invoice_slug') };
    } else if (mpId && mpId !== 'null') {
        body = { provider: 'mercadopago', payment_id: mpId };
    } else if (q.get('preference_id') || q.get('external_reference')) {
        body = null;   // voltou do Mercado Pago sem pagar
    }
    var cancelled = !body && (q.get('preference_id') || q.get('collection_status') === 'null');
    var res = cancelled ? { ok: false, error: 'not_paid' } : null;
    if (body) {
        try { res = await apiPost('/api/confirm', body); }
        catch (e) { res = { ok: false, error: e.message }; }
    }
    ['order_nsu', 'transaction_nsu', 'slug', 'invoice_slug', 'capture_method', 'receipt_url', 'payment_id', 'collection_id',
     'collection_status', 'status', 'external_reference', 'payment_type', 'merchant_order_id', 'preference_id', 'site_id',
     'processing_mode', 'merchant_account_id'].forEach(function (k) { q.delete(k); });
    if (!res) { return null; }
    history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : ''));
    return res;
}
function money(v) { return 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

function errMsg(e) { var k = (e && e.message) || e; return ERRORS[k] || k || 'Erro inesperado.'; }
function flash(el, msg, ok) {
    el.innerHTML = msg ? '<div class="alert ' + (ok ? 'ok' : 'err') + '">' + esc(msg) + '</div>' : '';
}
