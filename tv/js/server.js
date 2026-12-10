/* Identidade da TV (MAC + token) e comunicação com o servidor (Supabase). */
var Device = {
    /* MAC real da TV quando a Samsung libera; senão um MAC gerado e guardado.
     * O MAC gerado é "localmente administrado" (2º dígito = 2), então nunca colide com um real. */
    getMac: function () {
        var mac = null;
        try {
            if (window.webapis && webapis.network && webapis.network.getMac) {
                mac = webapis.network.getMac();
            }
        } catch (e) { mac = null; }
        if (mac && /^([0-9A-Fa-f]{2}[:-]?){5}[0-9A-Fa-f]{2}$/.test(mac) && !/^(00[:-]?){5}00$/.test(mac)) {
            return Device.format(mac);
        }
        var saved = Store.get('device_mac', null);
        if (saved) { return saved; }
        var hex = randomHex(6).toUpperCase();
        hex = hex.charAt(0) + '2' + hex.substr(2);
        saved = Device.format(hex);
        Store.set('device_mac', saved);
        return saved;
    },

    format: function (raw) {
        var h = String(raw).replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
        return h.match(/.{2}/g).join(':');
    },

    /* Segredo que só esta TV conhece; prova ao servidor que é a mesma TV. */
    getToken: function () {
        var t = Store.get('device_token', null);
        if (!t) { t = randomHex(32); Store.set('device_token', t); }
        return t;
    },

    getModel: function () {
        try {
            if (window.webapis && webapis.productinfo) { return webapis.productinfo.getRealModel(); }
        } catch (e) {}
        return IS_TIZEN ? 'Samsung TV' : 'Navegador';
    }
};

var Server = {
    rpc: function (fn, params, cb) {
        http('POST', CONFIG.SUPABASE_URL + '/rest/v1/rpc/' + fn, {
            json: true,
            timeout: 20000,
            headers: { 'apikey': CONFIG.SUPABASE_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify(params)
        }, cb);
    },

    /* Registra/atualiza a TV e baixa status + playlists.
     * Sem internet, usa o último resultado salvo enquanto ele ainda estiver dentro do prazo. */
    sync: function (cb) {
        Server.rpc('tv_sync', {
            p_mac: Device.getMac(),
            p_token: Device.getToken(),
            p_model: Device.getModel(),
            p_app_version: CONFIG.APP_VERSION
        }, function (err, data) {
            if (!err && data && data.ok) {
                data.fetched_at = new Date().toISOString();
                Store.set('last_sync', data);
                return cb(null, data);
            }
            if (!err && data && !data.ok) { return cb(new Error(data.error || 'Erro no servidor')); }

            var cached = Store.get('last_sync', null);
            if (cached && (cached.status === 'trial' || cached.status === 'active') &&
                new Date(cached.expires_at).getTime() > Date.now()) {
                cached.offline = true;
                return cb(null, cached);
            }
            cb(err || new Error('Erro no servidor'));
        });
    }
};
