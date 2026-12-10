/* Utilitários compartilhados (ES5). */
var KEY = {
    LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13,
    BACK: 10009, ESC: 27, BACKSPACE: 8,
    PLAY: 415, PAUSE: 19, PLAYPAUSE: 10252, STOP: 413, FF: 417, RW: 412,
    CH_UP: 427, CH_DOWN: 428
};
var IS_TIZEN = typeof window.tizen !== 'undefined';

function isBack(code) { return code === KEY.BACK || code === KEY.ESC || code === KEY.BACKSPACE; }

function $(id) { return document.getElementById(id); }

function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) { e.className = cls; }
    if (text !== undefined && text !== null) { e.textContent = text; }
    return e;
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

function fmtTime(s) {
    if (!isFinite(s) || s < 0) { s = 0; }
    s = Math.floor(s);
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    var mm = h ? (m < 10 ? '0' + m : m) : m;
    return (h ? h + ':' : '') + mm + ':' + (sec < 10 ? '0' + sec : sec);
}

function fmtDate(iso) {
    if (!iso) { return '—'; }
    var d = new Date(iso);
    function p(n) { return n < 10 ? '0' + n : n; }
    return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear();
}

function daysLeft(iso) {
    if (!iso) { return 0; }
    return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000));
}

var Store = {
    get: function (k, def) {
        try { var v = localStorage.getItem(k); return v === null ? def : JSON.parse(v); } catch (e) { return def; }
    },
    set: function (k, v) {
        try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {}
    },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
};

function randomHex(bytes) {
    var out = '', i, arr;
    if (window.crypto && window.crypto.getRandomValues) {
        arr = new Uint8Array(bytes);
        window.crypto.getRandomValues(arr);
        for (i = 0; i < bytes; i++) { out += (arr[i] < 16 ? '0' : '') + arr[i].toString(16); }
    } else {
        for (i = 0; i < bytes * 2; i++) { out += Math.floor(Math.random() * 16).toString(16); }
    }
    return out;
}

/* XHR com timeout. cb(err, data). json=true faz parse. */
function http(method, url, opts, cb) {
    opts = opts || {};
    var xhr = new XMLHttpRequest();
    var done = false;
    xhr.open(method, url, true);
    xhr.timeout = opts.timeout || CONFIG.HTTP_TIMEOUT;
    var h = opts.headers || {};
    for (var k in h) { if (h.hasOwnProperty(k)) { xhr.setRequestHeader(k, h[k]); } }
    function finish(err, data) { if (done) { return; } done = true; cb(err, data); }
    xhr.onload = function () {
        if (xhr.status < 200 || xhr.status >= 300) { return finish(new Error('HTTP ' + xhr.status)); }
        if (!opts.json) { return finish(null, xhr.responseText); }
        try { finish(null, JSON.parse(xhr.responseText)); }
        catch (e) { finish(new Error('Resposta inválida do servidor')); }
    };
    xhr.onerror = function () { finish(new Error('Falha de conexão')); };
    xhr.ontimeout = function () { finish(new Error('Tempo esgotado')); };
    xhr.send(opts.body || null);
    return xhr;
}

function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
}

/* Define background-image só se mudou (evita recarregar imagens) */
function setBg(node, url) {
    var v = url ? 'url("' + String(url).replace(/"/g, '%22') + '")' : '';
    if (node._bg !== v) { node._bg = v; node.style.backgroundImage = v; }
}
