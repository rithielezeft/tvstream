/*
 * Zeferius TV — player de mídia para TVs Samsung Tizen.
 * Telas: splash, ativação, escolha de playlist, navegação (abas), série, player.
 */
(function () {
    'use strict';

    var account = null;      // resposta do tv_sync
    var source = null;       // playlist aberta (M3USource | XtreamSource)
    var playlist = null;     // dados da playlist aberta

    // ================================================================== Helpers de tela
    var Toast = {
        timer: null,
        show: function (msg, ms) {
            var t = $('toast');
            t.textContent = msg;
            t.className = '';
            clearTimeout(this.timer);
            this.timer = setTimeout(function () { t.className = 'hidden'; }, ms || 4000);
        }
    };

    function siteUrl() {
        return (account && account.site_url) || CONFIG.SITE_URL_FALLBACK;
    }

    function statusLabel(acc) {
        if (!acc) { return ''; }
        if (acc.status === 'trial') { return 'Teste grátis · ' + daysLeft(acc.trial_ends_at) + ' dias restantes'; }
        if (acc.status === 'active') { return 'Assinatura ativa'; }
        if (acc.status === 'blocked') { return 'Dispositivo bloqueado'; }
        return 'Período expirado';
    }

    function resumeKey(id) { return 'resume_' + (playlist ? playlist.id : '') + '_' + id; }
    var Resume = {
        get: function (id) { return Store.get(resumeKey(id), null); },
        set: function (id, t, d) {
            if (d && t > 5 && t < d - 15) { Store.set(resumeKey(id), { t: t, d: d }); }
            else { Store.del(resumeKey(id)); }
        },
        pct: function (id) {
            var r = Resume.get(id);
            return r ? Math.round(r.t / r.d * 100) : 0;
        }
    };

    function setButtons(container, index) {
        var btns = container.querySelectorAll('.btn');
        for (var i = 0; i < btns.length; i++) {
            btns[i].className = 'btn' + (i === index ? ' focused' : '');
        }
        return btns;
    }

    function visibleButtons(container) {
        var all = container.querySelectorAll('.btn'), out = [];
        for (var i = 0; i < all.length; i++) { if (!all[i].classList.contains('hidden')) { out.push(all[i]); } }
        return out;
    }

    // ================================================================== Splash
    var Splash = {
        retry: null,
        show: function (msg, retry) {
            App.show('splash');
            $('splash-msg').textContent = msg;
            this.retry = retry || null;
            $('splash-actions').className = retry ? '' : 'hidden';
            $('splash').querySelector('.spinner').style.display = retry ? 'none' : 'block';
        },
        onKey: function (code) {
            if (!this.retry) { return; }
            if (code === KEY.ENTER) { this.retry(); }
            else if (isBack(code)) {
                if (account) { Activation.show('plerror'); } else { ExitDialog.open(); }
            }
        }
    };

    // ================================================================== Boot / sincronização
    function boot() {
        Splash.show('Conectando ao servidor…');
        Server.sync(function (err, data) {
            if (err) {
                return Splash.show('Não foi possível conectar ao servidor. Verifique a internet da TV.\n(' + err.message + ')', boot);
            }
            account = data;
            if (data.offline) { Toast.show('Sem conexão com o servidor: usando os dados salvos.'); }
            if (data.key_rotated) {
                Toast.show('Nova chave gerada para esta TV. Adicione sua playlist novamente pelo site.', 8000);
            }
            route();
        });
    }

    function route() {
        var pls = account.playlists || [];
        if (account.status === 'expired' || account.status === 'blocked' || !pls.length) {
            return Activation.show();
        }
        if (pls.length === 1) { return openPlaylist(pls[0]); }
        var last = Store.get('last_playlist', null);
        for (var i = 0; i < pls.length; i++) {
            if (pls[i].id === last) { return openPlaylist(pls[i]); }
        }
        Pick.show();
    }

    function openPlaylist(pl) {
        playlist = pl;
        Store.set('last_playlist', pl.id);
        Splash.show('Carregando "' + pl.name + '"…');
        source = createSource(pl);
        source.load(function done(err) {
            if (err && source.fallback) {
                source = source.fallback();
                return source.load(done);
            }
            if (err) {
                Activation.plError = err.message;
                return Splash.show(err.message, function () { openPlaylist(pl); });
            }
            Browse.open();
        });
    }

    // ================================================================== Ativação / assinatura
    var Activation = {
        index: 0,
        pollTimer: null,
        plError: '',

        show: function (mode) {
            App.show('activation');
            var a = account, site = siteUrl();
            $('act-mac').textContent = a.mac;
            $('act-key').textContent = a.key;
            $('act-site').textContent = site;
            try {
                QR.draw($('act-qr'), 'https://' + site.replace(/^https?:\/\//, '').replace(/\/+$/, '') +
                    '/?mac=' + a.mac.replace(/:/g, ''), 300);
            } catch (e) {}

            $('act-wa').textContent = CONFIG.SUPPORT_WHATSAPP;
            var st = $('act-status');
            st.className = 'status-line ' + a.status;
            if (a.status === 'trial') { st.textContent = 'Teste grátis · ' + daysLeft(a.trial_ends_at) + ' dias restantes'; }
            else if (a.status === 'active') { st.textContent = 'Assinatura ativa até ' + fmtDate(a.expires_at); }
            else if (a.status === 'blocked') { st.textContent = 'Dispositivo bloqueado'; }
            else { st.textContent = 'Expirou em ' + fmtDate(a.expires_at); }

            if (a.status === 'blocked') {
                $('act-title').textContent = 'Dispositivo bloqueado';
                $('act-text').textContent = 'Fale com o suporte no WhatsApp ' + CONFIG.SUPPORT_WHATSAPP;
            } else if (a.status === 'expired') {
                $('act-title').textContent = a.subscription_ends_at ? 'Sua assinatura venceu' : 'Seu período de teste terminou';
                $('act-text').textContent = 'Renove a assinatura anual pelo site ou com o seu revendedor.';
            } else if (mode === 'plerror') {
                $('act-title').textContent = 'Não foi possível abrir a playlist';
                $('act-text').textContent = this.plError || 'Confira os dados da playlist no site.';
            } else {
                $('act-title').textContent = 'Bem-vindo';
                $('act-text').textContent = 'Adicione sua playlist pelo site para começar.';
            }
            this.index = 0;
            setButtons($('activation'), 0);
            this.startPoll();
        },

        // Fica consultando o servidor: assim que o cliente enviar a playlist ou renovar, a TV segue sozinha
        startPoll: function () {
            var self = this;
            clearInterval(this.pollTimer);
            this.pollTimer = setInterval(function () {
                if (App.screen !== 'activation') { return clearInterval(self.pollTimer); }
                Server.sync(function (err, data) {
                    if (err || App.screen !== 'activation') { return; }
                    var before = account;
                    account = data;
                    var changed = data.status !== before.status ||
                        JSON.stringify(data.playlists) !== JSON.stringify(before.playlists) ||
                        data.key !== before.key;
                    if (changed) {
                        clearInterval(self.pollTimer);
                        if ((data.status === 'trial' || data.status === 'active') && data.playlists.length) {
                            Toast.show('Playlist recebida!');
                            route();
                        } else {
                            self.show();
                        }
                    }
                });
            }, CONFIG.POLL_INTERVAL);
        },

        onKey: function (code) {
            if (code === KEY.LEFT) { this.index = 0; }
            else if (code === KEY.RIGHT) { this.index = 1; }
            else if (code === KEY.ENTER) {
                clearInterval(this.pollTimer);
                if (this.index === 0) { boot(); } else { ExitDialog.open(); }
                return;
            } else if (isBack(code)) { ExitDialog.open(); return; }
            setButtons($('activation'), this.index);
        }
    };

    // ================================================================== Escolha de playlist
    var Pick = {
        list: null,
        show: function () {
            App.show('pick');
            if (!this.list) {
                this.list = new VList($('pick-list'), {
                    rows: 6, cellW: 1100, cellH: 116, cellClass: 'pick-cell',
                    render: function (c, pl) {
                        c.innerHTML = '<div class="pc-name">' + escapeHtml(pl.name) + '</div>';
                    }
                });
            }
            var pls = account.playlists, idx = 0;
            for (var i = 0; i < pls.length; i++) { if (playlist && pls[i].id === playlist.id) { idx = i; } }
            this.list.setItems(pls, idx);
            this.list.setActive(true);
        },
        onKey: function (code) {
            if (this.list.move(code)) { return; }
            if (code === KEY.ENTER) { openPlaylist(this.list.current()); }
            else if (isBack(code)) {
                if (source) { Browse.open(true); } else { ExitDialog.open(); }
            }
        }
    };

    // ================================================================== Navegação principal
    var TABS = ['live', 'movies', 'series', 'account'];

    var Browse = {
        tab: 'live',
        zone: 'cats',            // tabs | cats | content
        cats: null, live: null, grid: null,
        catIndex: { live: 0, movies: 0, series: 0 },
        itemIndex: {},           // posição salva por categoria
        loadTimer: null,
        loadSeq: 0,
        accIndex: 0,
        currentCat: null,

        init: function () {
            this.cats = new VList($('cats'), {
                rows: 12, cellW: 460, cellH: 73, cellClass: 'cat-cell',
                render: function (c, cat) { c.textContent = cat.name; }
            });
            this.live = new VList($('content-live'), {
                rows: 9, cellW: 1300, cellH: 91, cellClass: 'live-cell', empty: 'Nenhum canal nesta categoria.',
                render: function (c, ch, i) {
                    if (!c._built) {
                        c.innerHTML = '<div class="lc-num"></div><div class="lc-logo"></div><div class="lc-name"></div>';
                        c._built = true;
                    }
                    c.childNodes[0].textContent = ch.num || (i + 1);
                    setBg(c.childNodes[1], ch.logo);
                    c.childNodes[2].textContent = ch.name;
                }
            });
            this.grid = new VList($('content-grid'), {
                cols: 6, rows: 2, cellW: 216, cellH: 410, cellClass: 'poster-cell', empty: 'Nada nesta categoria.',
                render: function (c, it) {
                    if (!c._built) {
                        c.innerHTML = '<div class="pc-img"><div class="pc-noimg"></div><div class="pc-rate"></div><div class="pc-prog"></div></div><div class="pc-title"></div>';
                        c._built = true;
                    }
                    var img = c.childNodes[0];
                    setBg(img, it.logo);
                    img.childNodes[0].textContent = it.logo ? '' : it.name;
                    var rate = fmtRating(it.rating);
                    img.childNodes[1].textContent = rate ? '★ ' + rate : '';
                    img.childNodes[1].style.display = rate ? '' : 'none';
                    img.childNodes[2].style.width = it.type === 'movie' ? Resume.pct(it.id) + '%' : '0';
                    c.childNodes[1].textContent = it.name;
                }
            });
            this.inited = true;
        },

        open: function (keepState) {
            if (!this.inited) { this.init(); }
            App.show('browse');
            $('top-playlist').textContent = playlist ? playlist.name : '';
            if (!keepState) {
                this.catIndex = { live: 0, movies: 0, series: 0 };
                this.itemIndex = {};
                this.tab = 'live';
                // abre na primeira seção que tiver conteúdo
                for (var i = 0; i < 3; i++) {
                    if (source.sections[TABS[i]].length) { this.tab = TABS[i]; break; }
                }
            }
            this.zone = 'cats';
            this.switchTab(this.tab);
            if (account && account.status === 'trial') {
                Toast.show('Teste grátis: ' + daysLeft(account.trial_ends_at) + ' dias restantes', 3000);
            }
        },

        // Volta do player/série sem recarregar nada
        resume: function () {
            App.show('browse');
            this.grid.draw();
            this.applyFocus();
        },

        switchTab: function (tab) {
            this.tab = tab;
            var tabs = $('tabs').querySelectorAll('.tab');
            for (var i = 0; i < tabs.length; i++) {
                tabs[i].className = 'tab' + (TABS[i] === tab ? ' selected' : '');
            }
            var isAcc = tab === 'account';
            $('cats-panel').className = isAcc ? 'hidden' : '';
            $('account').className = 'content-view' + (isAcc ? '' : ' hidden');
            $('content-live').className = 'content-view' + (tab === 'live' ? '' : ' hidden');
            $('content-grid').className = 'content-view' + (tab === 'movies' || tab === 'series' ? '' : ' hidden');
            $('content-loading').className = 'hidden';
            if (isAcc) {
                $('content-panel').style.left = '96px';
                $('content-title').textContent = 'Minha conta';
                this.renderAccount();
            } else {
                $('content-panel').style.left = '560px';
                var cats = source.sections[tab];
                this.cats.setItems(cats, this.catIndex[tab], 'Esta playlist não tem ' +
                    { live: 'canais ao vivo.', movies: 'filmes.', series: 'séries.' }[tab]);
                this.loadCategory(true);
            }
            this.applyFocus();
        },

        contentList: function () { return this.tab === 'live' ? this.live : this.grid; },

        loadCategory: function (immediate) {
            var self = this;
            clearTimeout(this.loadTimer);
            var cat = this.cats.current();
            var list = this.contentList();
            if (!cat) { list.setItems([], 0); $('content-title').textContent = ''; return; }
            $('content-title').textContent = cat.name;
            if (cat.items) { return this.showItems(cat); }

            list.setItems([], 0, ' ');
            $('content-loading').className = '';
            var seq = ++this.loadSeq;
            // pequeno atraso: navegar rápido pelas categorias não dispara várias requisições
            this.loadTimer = setTimeout(function () {
                source.loadCategory(self.tab, cat, function (err) {
                    if (seq !== self.loadSeq) { return; }
                    $('content-loading').className = 'hidden';
                    if (err) { list.setItems([], 0, 'Erro ao carregar: ' + err.message); return; }
                    self.showItems(cat);
                });
            }, immediate ? 0 : 350);
        },

        showItems: function (cat) {
            $('content-loading').className = 'hidden';
            var key = this.tab + ':' + cat.id;
            this.contentList().setItems(cat.items, this.itemIndex[key] || 0,
                this.tab === 'live' ? 'Nenhum canal nesta categoria.' : 'Nada nesta categoria.');
            this.contentList().setActive(this.zone === 'content');
        },

        saveItemIndex: function () {
            var cat = this.cats.current();
            if (cat) { this.itemIndex[this.tab + ':' + cat.id] = this.contentList().index; }
        },

        applyFocus: function () {
            var tabs = $('tabs').querySelectorAll('.tab');
            for (var i = 0; i < tabs.length; i++) {
                var cls = 'tab';
                if (TABS[i] === this.tab) { cls += this.zone === 'tabs' ? ' focused' : ' selected'; }
                tabs[i].className = cls;
            }
            if (this.tab === 'account') {
                var btns = visibleButtons($('account'));
                for (var b = 0; b < btns.length; b++) {
                    btns[b].className = 'btn' + (this.zone === 'content' && b === this.accIndex ? ' focused' : '');
                }
                return;
            }
            this.cats.setActive(this.zone === 'cats');
            this.contentList().setActive(this.zone === 'content');
        },

        renderAccount: function () {
            var a = account;
            var wn = document.querySelectorAll('.wa-num'); for (var wi = 0; wi < wn.length; wi++) wn[wi].textContent = CONFIG.SUPPORT_WHATSAPP;
            $('acc-mac').textContent = a.mac;
            $('acc-key').textContent = a.key;
            $('acc-status').textContent = statusLabel(a);
            $('acc-exp').textContent = fmtDate(a.expires_at);
            $('acc-pl').textContent = playlist ? playlist.name : '—';
            $('acc-help').textContent = 'Gerencie suas playlists em ' + siteUrl() + ' usando o MAC e a chave.';
            var sw = $('account').querySelector('[data-act="switch"]');
            sw.className = 'btn' + ((a.playlists || []).length > 1 ? '' : ' hidden');
            this.accIndex = 0;
        },

        accountAction: function () {
            var act = visibleButtons($('account'))[this.accIndex].getAttribute('data-act');
            if (act === 'reload') { source = null; boot(); }
            else if (act === 'switch') { Pick.show(); }
            else if (act === 'exit') { ExitDialog.open(); }
        },

        openItem: function () {
            var list = this.contentList(), it = list.current();
            if (!it) { return; }
            this.saveItemIndex();
            if (it.type === 'live') {
                Player.playLive(list.items, list.index, this.cats.current().name);
            } else if (it.type === 'movie') {
                MovieScreen.open(it);
            } else {
                SeriesScreen.open(it);
            }
        },

        onKey: function (code) {
            var z = this.zone;

            if (z === 'tabs') {
                var t = TABS.indexOf(this.tab);
                if (code === KEY.LEFT && t > 0) { this.switchTab(TABS[t - 1]); this.zone = 'tabs'; }
                else if (code === KEY.RIGHT && t < TABS.length - 1) { this.switchTab(TABS[t + 1]); this.zone = 'tabs'; }
                else if (code === KEY.DOWN || code === KEY.ENTER) {
                    this.zone = this.tab === 'account' ? 'content' : (this.cats.items.length ? 'cats' : 'tabs');
                } else if (isBack(code)) { ExitDialog.open(); return; }
                this.applyFocus();
                return;
            }

            if (this.tab === 'account') {
                var n = visibleButtons($('account')).length;
                if (code === KEY.LEFT && this.accIndex > 0) { this.accIndex--; }
                else if (code === KEY.RIGHT && this.accIndex < n - 1) { this.accIndex++; }
                else if (code === KEY.UP || isBack(code)) { this.zone = 'tabs'; }
                else if (code === KEY.ENTER) { this.accountAction(); return; }
                this.applyFocus();
                return;
            }

            if (z === 'cats') {
                if (this.cats.move(code)) {
                    this.catIndex[this.tab] = this.cats.index;
                    this.loadCategory(false);
                    return;
                }
                if (code === KEY.UP) { this.zone = 'tabs'; }
                else if ((code === KEY.RIGHT || code === KEY.ENTER) && this.contentList().items.length) { this.zone = 'content'; }
                else if (isBack(code)) { this.zone = 'tabs'; }
                this.applyFocus();
                return;
            }

            // z === 'content'
            var list = this.contentList();
            if (list.move(code)) { this.saveItemIndex(); return; }
            if (code === KEY.LEFT || isBack(code)) { this.zone = 'cats'; }
            else if (code === KEY.UP) { this.zone = 'tabs'; }
            else if (code === KEY.ENTER || code === KEY.PLAY || code === KEY.PLAYPAUSE) { this.openItem(); return; }
            this.applyFocus();
        }
    };

    function hhmm(ts) {
        var d = new Date(ts * 1000);
        return (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes();
    }

    // Linha "2023 · Ação, Drama · 2h 05min · ★ 7,4"
    function metaLine(d, extra) {
        var parts = [];
        if (d.year) { parts.push(d.year); }
        if (d.genre) { parts.push(d.genre); }
        if (d.duration) { parts.push(d.duration); }
        if (extra) { parts.push(extra); }
        if (d.rating) { parts.push('★ ' + d.rating); }
        return parts.join('  ·  ');
    }

    // ================================================================== Filme (detalhes)
    var MovieScreen = {
        item: null, info: null, index: 0, seq: 0,

        open: function (item) {
            var self = this, seq = ++this.seq;
            this.item = item;
            this.info = null;
            this.index = 0;
            App.show('movie');
            this.fill(normInfo(null, item));
            $('movie-loading').className = '';
            source.loadMovie(item, function (err, info) {
                if (seq !== self.seq) { return; }
                $('movie-loading').className = 'hidden';
                self.info = info || normInfo(null, item);
                self.fill(self.info);
            });
        },

        fill: function (d) {
            $('movie-title').textContent = d.name || this.item.name;
            $('movie-meta').textContent = metaLine(d);
            $('movie-plot').textContent = d.plot || '';
            var credits = [];
            if (d.director) { credits.push('Direção: ' + d.director); }
            if (d.cast) { credits.push('Elenco: ' + d.cast); }
            $('movie-credits').textContent = credits.join('\n');
            setBg($('movie-poster'), d.poster || this.item.logo);
            $('movie-poster').className = (d.poster || this.item.logo) ? '' : 'noimg';
            $('movie-noimg').textContent = (d.poster || this.item.logo) ? '' : (d.name || this.item.name);
            setBg($('movie-bg'), d.backdrop || d.poster || this.item.logo);
            this.renderButtons();
        },

        renderButtons: function () {
            var r = Resume.get(this.item.id);
            $('movie-play').textContent = r ? '▶  Continuar de ' + fmtTime(r.t) : '▶  Assistir';
            $('movie-restart').className = 'btn' + (r ? '' : ' hidden');
            $('movie-prog').style.width = Resume.pct(this.item.id) + '%';
            $('movie-progbar').className = r ? '' : 'hidden';
            var n = visibleButtons($('movie-actions')).length;
            if (this.index >= n) { this.index = n - 1; }
            var btns = visibleButtons($('movie-actions'));
            for (var i = 0; i < btns.length; i++) { btns[i].className = 'btn' + (i === this.index ? ' focused' : ''); }
        },

        resume: function () {
            App.show('movie');
            this.renderButtons();
        },

        play: function (fromStart) {
            if (fromStart) { Resume.set(this.item.id, 0, 0); }
            var d = this.info || {};
            Player.playVod(this.item, { title: d.name || this.item.name, subtitle: metaLine(d), back: 'movie' });
        },

        onKey: function (code) {
            var n = visibleButtons($('movie-actions')).length;
            if (code === KEY.LEFT && this.index > 0) { this.index--; }
            else if (code === KEY.RIGHT && this.index < n - 1) { this.index++; }
            else if (code === KEY.ENTER) {
                var act = visibleButtons($('movie-actions'))[this.index].getAttribute('data-act');
                if (act === 'back') { Browse.resume(); } else { this.play(act === 'restart'); }
                return;
            } else if (code === KEY.PLAY || code === KEY.PLAYPAUSE) { this.play(false); return; }
            else if (isBack(code)) { Browse.resume(); return; }
            this.renderButtons();
        }
    };

    // ================================================================== Série
    var SeriesScreen = {
        data: null, item: null,
        seasons: null, episodes: null,
        zone: 'episodes',
        seq: 0,

        init: function () {
            this.seasons = new VList($('seasons'), {
                rows: 9, cellW: 380, cellH: 73, cellClass: 'cat-cell',
                render: function (c, s) { c.textContent = s.name + ' (' + s.episodes.length + ')'; }
            });
            this.episodes = new VList($('episodes'), {
                rows: 4, cellW: 1320, cellH: 165, cellClass: 'ep-cell', empty: 'Nenhum episódio.',
                render: function (c, ep) {
                    if (!c._built) {
                        c.innerHTML = '<div class="ep-thumb"><div class="ep-prog"></div></div>' +
                            '<div class="ep-info"><div class="ep-title"></div><div class="ep-plot"></div></div>';
                        c._built = true;
                    }
                    setBg(c.childNodes[0], ep.thumb);
                    c.childNodes[0].childNodes[0].style.width = Resume.pct(ep.id) + '%';
                    c.childNodes[1].childNodes[0].textContent = 'E' + ep.number + ' · ' + (ep.title || '');
                    c.childNodes[1].childNodes[1].textContent = (ep.duration ? ep.duration + (ep.plot ? ' · ' : '') : '') + (ep.plot || '');
                }
            });
            this.inited = true;
        },

        open: function (item) {
            if (!this.inited) { this.init(); }
            var self = this, seq = ++this.seq;
            this.item = item;
            this.data = null;
            App.show('series');
            $('series-title').textContent = item.name;
            $('series-plot').textContent = item.plot || '';
            $('series-meta').textContent = item.rating ? '★ ' + fmtRating(item.rating) : '';
            $('series-cast').textContent = '';
            setBg($('series-bg'), item.logo);
            this.seasons.setItems([], 0, ' ');
            this.episodes.setItems([], 0, ' ');
            $('series-loading').className = '';
            source.loadSeries(item, function (err, data) {
                if (seq !== self.seq) { return; }
                $('series-loading').className = 'hidden';
                if (err) { self.episodes.setItems([], 0, 'Erro ao carregar: ' + err.message); return; }
                self.data = data;
                $('series-title').textContent = data.name;
                $('series-plot').textContent = data.plot;
                $('series-meta').textContent = metaLine(data, data.seasons.length + (data.seasons.length === 1 ? ' temporada' : ' temporadas'));
                $('series-cast').textContent = data.cast ? 'Elenco: ' + data.cast : '';
                if (data.backdrop || data.cover) { setBg($('series-bg'), data.backdrop || data.cover); }

                // abre na temporada/episódio onde parou
                var last = Store.get('series_pos_' + (playlist ? playlist.id : '') + '_' + item.id, null);
                var si = last && last.s < data.seasons.length ? last.s : 0;
                self.seasons.setItems(data.seasons, si, 'Nenhuma temporada.');
                var ei = last && last.s === si ? last.e : 0;
                self.episodes.setItems(data.seasons[si] ? data.seasons[si].episodes : [], ei);
                self.zone = 'episodes';
                self.applyFocus();
            });
        },

        resume: function () {
            App.show('series');
            if (this.data) {
                var last = Store.get('series_pos_' + (playlist ? playlist.id : '') + '_' + this.item.id, null);
                if (last) {
                    this.seasons.setItems(this.data.seasons, last.s);
                    this.episodes.setItems(this.data.seasons[last.s].episodes, last.e);
                }
            }
            this.applyFocus();
        },

        applyFocus: function () {
            this.seasons.setActive(this.zone === 'seasons');
            this.episodes.setActive(this.zone === 'episodes');
        },

        onKey: function (code) {
            if (!this.data) { if (isBack(code)) { Browse.resume(); } return; }
            if (this.zone === 'seasons') {
                if (this.seasons.move(code)) {
                    this.episodes.setItems(this.seasons.current().episodes, 0);
                    this.applyFocus();
                    return;
                }
                if (code === KEY.RIGHT || code === KEY.ENTER) { this.zone = 'episodes'; }
                else if (isBack(code)) { Browse.resume(); return; }
            } else {
                if (this.episodes.move(code)) { return; }
                if (code === KEY.LEFT) { this.zone = 'seasons'; }
                else if (isBack(code)) { Browse.resume(); return; }
                else if (code === KEY.ENTER || code === KEY.PLAY || code === KEY.PLAYPAUSE) {
                    if (this.episodes.current()) {
                        Player.playEpisode(this.item, this.data, this.seasons.index, this.episodes.index);
                    }
                    return;
                }
            }
            this.applyFocus();
        }
    };

    // ================================================================== Player
    var SEEK_STEP = 10;

    var Player = {
        mode: null,            // 'live' | 'vod'
        item: null,
        opts: null,
        hideTimer: null, stateTimer: null, saveTimer: null, bannerTimer: null,
        // ao vivo
        liveItems: null, liveIndex: 0, liveCat: '', zapTimer: null,
        // séries
        series: null, seriesData: null, sIdx: 0, eIdx: 0,
        skipVisible: false, nextVisible: false, nextDismissed: false,
        nextFocus: 0, nextCount: 0, nextTimer: null,

        init: function () {
            var self = this;
            Engine.init({
                buffering: function (on) { $('spinner').className = on ? 'spinner show' : 'spinner'; },
                ready: function () { self.onReady(); },
                playing: function () { self.scheduleHide(); },
                time: function () { self.updateProgress(); self.checkMarkers(); },
                ended: function () {
                    if (self.mode !== 'vod') { return; }
                    Resume.set(self.item.id, 0, 0);
                    if (self.hasNext()) { self.playNext(); } else { self.close(); }
                },
                error: function (msg) { self.onError(msg); }
            });
            document.addEventListener('visibilitychange', function () {
                if (document.hidden && App.screen === 'player') { Engine.pause(); }
            });
        },

        // ---------- Programação (EPG) ----------
        epgCache: {},
        showEpg: function (ch) {
            var self = this, box = $('live-epg');
            var c = this.epgCache[ch.id], now = Date.now() / 1000;
            function render(list) {
                if (self.item !== ch) { return; }
                if (!list || !list.length) { box.innerHTML = ''; return; }
                var html = '', cur = list[0];
                var pct = cur.end > cur.start ? Math.max(0, Math.min(100, (now - cur.start) / (cur.end - cur.start) * 100)) : 0;
                html += '<div class="epg-now"><span class="epg-tag">AGORA</span> <span class="epg-time">' + hhmm(cur.start) + '–' + hhmm(cur.end) +
                        '</span> ' + escapeHtml(cur.title) + '</div><div class="epg-bar"><div style="width:' + pct.toFixed(0) + '%"></div></div>';
                if (list[1]) {
                    html += '<div class="epg-next"><span class="epg-tag dim">DEPOIS</span> <span class="epg-time">' + hhmm(list[1].start) + '</span> ' +
                            escapeHtml(list[1].title) + '</div>';
                }
                box.innerHTML = html;
            }
            box.innerHTML = '';
            if (c && c.until > now) { return render(c.list); }
            if (!source.loadEpg) { return; }
            source.loadEpg(ch, function (err, list) {
                list = err ? [] : (list || []);
                self.epgCache[ch.id] = { list: list, until: now + (list.length ? Math.max(60, Math.min(600, list[0].end - now)) : 300) };
                render(list);
            });
        },

        // ---------- Ao vivo ----------
        playLive: function (items, index, catName) {
            this.mode = 'live';
            this.liveItems = items;
            this.liveCat = catName;
            $('player').className = 'screen active live';
            App.show('player');
            this.tuneTo(index);
        },

        tuneTo: function (index) {
            var self = this;
            this.liveIndex = index;
            var ch = this.liveItems[index];
            this.item = ch;
            this.showBanner();
            this.hideError();
            Engine.stop();
            // Espera um instante antes de abrir: zapear rápido não abre vários streams
            clearTimeout(this.zapTimer);
            this.zapTimer = setTimeout(function () {
                Engine.open(source.urlFor(ch), 0, true);
            }, 400);
        },

        showBanner: function () {
            var ch = this.item;
            $('live-num').textContent = ch.num || (this.liveIndex + 1);
            $('live-name').textContent = ch.name;
            $('live-cat').textContent = this.liveCat;
            setBg($('live-logo'), ch.logo);
            this.showEpg(ch);
            $('live-banner').className = '';
            clearTimeout(this.bannerTimer);
            this.bannerTimer = setTimeout(function () { $('live-banner').className = 'hidden'; }, 5000);
        },

        // ---------- Filmes e episódios ----------
        playVod: function (item, opts) {
            this.mode = 'vod';
            this.item = item;
            this.opts = opts || {};
            this.nextDismissed = false;
            this.setSkip(false);
            this.hideNext();
            $('player').className = 'screen active';
            App.show('player');
            $('live-banner').className = 'hidden';
            $('player-title').textContent = this.opts.title || item.name || '';
            $('player-subtitle').textContent = this.opts.subtitle || '';
            $('player-state').textContent = '';
            this.hideError();
            this.resetProgress();
            this.showUI();

            var saved = Resume.get(item.id);
            this.resumeFrom = saved ? saved.t : 0;
            Engine.open(source.urlFor(item), this.resumeFrom, false);

            var self = this;
            clearInterval(this.saveTimer);
            this.saveTimer = setInterval(function () { self.savePosition(); }, 5000);
        },

        playEpisode: function (seriesItem, data, sIdx, eIdx) {
            this.series = seriesItem;
            this.seriesData = data;
            this.sIdx = sIdx;
            this.eIdx = eIdx;
            Store.set('series_pos_' + (playlist ? playlist.id : '') + '_' + seriesItem.id, { s: sIdx, e: eIdx });
            var ep = data.seasons[sIdx].episodes[eIdx];
            ep.type = ep.type || 'episode';
            this.playVod(ep, {
                title: data.name,
                subtitle: 'T' + ep.season + ':E' + ep.number + (ep.title ? '  ·  ' + ep.title : ''),
                back: 'series'
            });
        },

        onReady: function () {
            if (this.mode === 'vod' && this.resumeFrom) {
                this.flashState('Continuando de ' + fmtTime(this.resumeFrom));
            }
            this.updateProgress();
        },

        close: function () {
            clearTimeout(this.zapTimer);
            if (this.mode === 'vod') {
                this.savePosition();
                if (this.hasNext() && this.inCredits()) {
                    Resume.set(this.item.id, 0, 0);
                    var n = this.nextIndex();
                    Store.set('series_pos_' + (playlist ? playlist.id : '') + '_' + this.series.id, { s: n.s, e: n.e });
                }
            }
            this.setSkip(false);
            this.hideNext();
            clearInterval(this.saveTimer);
            clearTimeout(this.hideTimer);
            Engine.stop();
            $('spinner').className = 'spinner';
            this.hideError();
            $('player').className = 'screen';

            if (this.mode === 'live') {
                // volta para a lista com o canal atual selecionado
                Browse.live.index = this.liveIndex;
                Browse.live.ensureVisible();
                Browse.saveItemIndex();
                Browse.resume();
            } else if (this.opts && this.opts.back === 'series') {
                SeriesScreen.resume();
            } else if (this.opts && this.opts.back === 'movie') {
                MovieScreen.resume();
            } else {
                Browse.resume();
            }
            this.mode = null;
        },

        savePosition: function () {
            if (this.mode === 'vod' && this.item && Engine.duration()) {
                Resume.set(this.item.id, Engine.currentTime(), Engine.duration());
            }
        },

        // ---------- Pular abertura / próximo episódio ----------
        nextIndex: function () {
            if (!this.seriesData || !this.opts || this.opts.back !== 'series') { return null; }
            var seasons = this.seriesData.seasons;
            if (this.eIdx < seasons[this.sIdx].episodes.length - 1) { return { s: this.sIdx, e: this.eIdx + 1 }; }
            for (var s = this.sIdx + 1; s < seasons.length; s++) {
                if (seasons[s].episodes.length) { return { s: s, e: 0 }; }
            }
            return null;
        },

        hasNext: function () { return this.mode === 'vod' && !!this.nextIndex(); },

        creditsStart: function () {
            var d = Engine.duration();
            if (!d) { return Infinity; }
            var cs = this.item.creditsStart;
            return (cs && cs < d) ? cs : Math.max(0, d - 20);
        },

        inCredits: function () { return Engine.currentTime() >= this.creditsStart(); },

        checkMarkers: function () {
            if (this.mode !== 'vod' || !this.item) { return; }
            var t = Engine.currentTime(), intro = this.item.intro;
            this.setSkip(!!(intro && t >= intro.start && t < intro.end - 1));
            if (!this.hasNext()) { return; }
            if (this.inCredits()) {
                if (!this.nextVisible && !this.nextDismissed) { this.showNext(); }
            } else {
                if (this.nextVisible) { this.hideNext(); }
                this.nextDismissed = false;
            }
        },

        setSkip: function (show) {
            if (show === this.skipVisible) { return; }
            this.skipVisible = show;
            $('skip-intro').className = 'player-btn focused' + (show ? '' : ' hidden');
        },

        showNext: function () {
            var self = this, n = this.nextIndex();
            var ep = this.seriesData.seasons[n.s].episodes[n.e];
            setBg($('next-thumb'), ep.thumb);
            $('next-title').textContent = 'T' + ep.season + ':E' + ep.number + (ep.title ? '  ·  ' + ep.title : '');
            this.nextVisible = true;
            this.setSkip(false);
            this.setNextFocus(0);
            $('next-ep').className = '';
            this.nextCount = 10;
            $('next-count').textContent = this.nextCount;
            clearInterval(this.nextTimer);
            this.nextTimer = setInterval(function () {
                if (Engine.isPaused()) { return; }
                self.nextCount--;
                $('next-count').textContent = self.nextCount;
                if (self.nextCount <= 0) { self.playNext(); }
            }, 1000);
        },

        hideNext: function () {
            clearInterval(this.nextTimer);
            this.nextVisible = false;
            $('next-ep').className = 'hidden';
        },

        setNextFocus: function (i) {
            this.nextFocus = i;
            var b = $('next-ep').querySelectorAll('.player-btn');
            for (var k = 0; k < b.length; k++) { b[k].className = 'player-btn' + (k === i ? ' focused' : ''); }
        },

        playNext: function () {
            var n = this.nextIndex();
            if (!n) { return; }
            Resume.set(this.item.id, 0, 0);
            clearInterval(this.nextTimer);
            this.playEpisode(this.series, this.seriesData, n.s, n.e);
        },

        // ---------- Controles ----------
        togglePlay: function () {
            if (Engine.isPaused()) { Engine.play(); this.flashState('▶  Reproduzindo'); this.scheduleHide(); }
            else { Engine.pause(); $('player-state').textContent = '❚❚  Pausado'; this.showUI(true); }
        },

        seek: function (delta) {
            if (!Engine.duration()) { return; }
            Engine.seek(Engine.currentTime() + delta);
            this.flashState((delta > 0 ? '» +' : '« ') + delta + 's');
            this.updateProgress();
        },

        resetProgress: function () {
            $('progress-fill').style.width = '0';
            $('progress-buffer').style.width = '0';
            $('progress-knob').style.left = '0';
            $('time-cur').textContent = '0:00';
            $('time-dur').textContent = '0:00';
        },

        updateProgress: function () {
            if (this.mode !== 'vod') { return; }
            var d = Engine.duration(), t = Engine.currentTime();
            if (!d) { return; }
            var pct = (t / d * 100) + '%';
            $('progress-fill').style.width = pct;
            $('progress-knob').style.left = pct;
            var b = Engine.bufferedEnd();
            $('progress-buffer').style.width = b ? (b / d * 100) + '%' : '0';
            $('time-cur').textContent = fmtTime(t);
            $('time-dur').textContent = fmtTime(d);
        },

        flashState: function (text) {
            var s = $('player-state');
            s.textContent = text;
            clearTimeout(this.stateTimer);
            this.stateTimer = setTimeout(function () {
                s.textContent = Engine.isPaused() ? '❚❚  Pausado' : '';
            }, 1500);
        },

        showUI: function (keep) {
            $('player-ui').className = '';
            clearTimeout(this.hideTimer);
            if (!keep) { this.scheduleHide(); }
        },

        scheduleHide: function () {
            clearTimeout(this.hideTimer);
            this.hideTimer = setTimeout(function () {
                if (!Engine.isPaused()) { $('player-ui').className = 'hide'; }
            }, 4000);
        },

        onError: function (msg) {
            $('spinner').className = 'spinner';
            var extra = '';
            if (!Engine.usingAVPlay() && this.item && /\.(m3u8|ts)(\?|$)/i.test(source.urlFor(this.item))) {
                extra = '<br><small>No navegador do PC alguns formatos não tocam; na TV usamos o player Samsung.</small>';
            }
            $('player-error').innerHTML = escapeHtml(msg) + extra + '<br><br><small>' +
                (this.mode === 'live' ? '▲ ▼ trocar de canal · ' : '') + 'VOLTAR para sair</small>';
            $('player-error').className = 'show';
        },

        hideError: function () { $('player-error').className = ''; },

        onKey: function (code) {
            if (isBack(code) || code === KEY.STOP) { this.close(); return; }

            if (this.mode === 'live') {
                var n = this.liveItems.length;
                if (code === KEY.UP || code === KEY.CH_UP) { this.tuneTo((this.liveIndex - 1 + n) % n); }
                else if (code === KEY.DOWN || code === KEY.CH_DOWN) { this.tuneTo((this.liveIndex + 1) % n); }
                else { this.showBanner(); }
                return;
            }

            this.showUI();
            if (this.nextVisible) {
                if (code === KEY.LEFT) { this.setNextFocus(0); return; }
                if (code === KEY.RIGHT) { this.setNextFocus(1); return; }
                if (code === KEY.ENTER) {
                    if (this.nextFocus === 0) { this.playNext(); }
                    else { this.nextDismissed = true; this.hideNext(); }
                    return;
                }
            }
            if (this.skipVisible && code === KEY.ENTER) {
                Engine.seek(this.item.intro.end);
                this.setSkip(false);
                this.flashState('⏭  Abertura pulada');
                return;
            }
            switch (code) {
                case KEY.ENTER: case KEY.PLAYPAUSE: this.togglePlay(); break;
                case KEY.PLAY: if (Engine.isPaused()) { this.togglePlay(); } break;
                case KEY.PAUSE: if (!Engine.isPaused()) { this.togglePlay(); } break;
                case KEY.LEFT: case KEY.RW: this.seek(-SEEK_STEP); break;
                case KEY.RIGHT: case KEY.FF: this.seek(SEEK_STEP); break;
            }
        }
    };

    // ================================================================== Diálogo de saída
    var ExitDialog = {
        index: 1,
        open: function () { $('exit-dialog').className = ''; App.overlay = this; this.index = 1; setButtons($('exit-dialog'), 1); },
        close: function () { $('exit-dialog').className = 'hidden'; App.overlay = null; },
        onKey: function (code) {
            if (code === KEY.LEFT) { this.index = 0; }
            else if (code === KEY.RIGHT) { this.index = 1; }
            else if (code === KEY.ENTER) { if (this.index === 0) { exitApp(); } else { this.close(); } return; }
            else if (isBack(code)) { this.close(); return; }
            setButtons($('exit-dialog'), this.index);
        }
    };

    function exitApp() {
        Engine.stop();
        if (IS_TIZEN) { try { tizen.application.getCurrentApplication().exit(); return; } catch (e) {} }
        window.close();
    }

    // ================================================================== App
    var SCREENS = {
        splash: Splash, activation: Activation, pick: Pick,
        browse: Browse, movie: MovieScreen, series: SeriesScreen, player: Player
    };

    var App = {
        screen: 'splash',
        overlay: null,
        show: function (name) {
            for (var s in SCREENS) {
                if (SCREENS.hasOwnProperty(s) && s !== 'player') {
                    $(s).className = 'screen' + (s === name ? ' active' : '');
                }
            }
            if (name !== 'player') { $('player').className = 'screen'; }
            this.screen = name;
        },
        onKeyDown: function (e) {
            var code = e.keyCode;
            if (code === KEY.BACKSPACE || (code >= 37 && code <= 40)) { e.preventDefault(); }
            if (App.overlay) { return App.overlay.onKey(code); }
            var s = SCREENS[App.screen];
            if (s && s.onKey) { s.onKey(code); }
        }
    };

    function registerKeys() {
        if (!IS_TIZEN) { return; }
        var keys = ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop',
                    'MediaFastForward', 'MediaRewind', 'ChannelUp', 'ChannelDown'];
        for (var i = 0; i < keys.length; i++) {
            try { tizen.tvinputdevice.registerKey(keys[i]); } catch (e) {}
        }
    }

    function fitToWindow() {
        if (IS_TIZEN) { return; }
        var s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080), app = $('app');
        app.style.transform = 'scale(' + s + ')';
        app.style.left = ((window.innerWidth - 1920 * s) / 2) + 'px';
        app.style.top = ((window.innerHeight - 1080 * s) / 2) + 'px';
    }

    function tickClock() {
        var d = new Date();
        $('top-clock').textContent = (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' +
                                     (d.getMinutes() < 10 ? '0' : '') + d.getMinutes();
    }

    window.onload = function () {
        registerKeys();
        fitToWindow();
        window.addEventListener('resize', fitToWindow);
        document.addEventListener('keydown', App.onKeyDown);
        Player.init();
        tickClock();
        setInterval(tickClock, 30000);
        boot();
    };

    // exposto só para testes automatizados no navegador
    window.__app = { App: App, Browse: Browse, Player: Player, SeriesScreen: SeriesScreen, MovieScreen: MovieScreen };
})();
