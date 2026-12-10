/*
 * Leitores de playlist: M3U/M3U8 e Xtream Codes.
 * Os dois entregam o mesmo formato para a interface:
 *   source.sections = { live: [cat], movies: [cat], series: [cat] }
 *   cat  = { id, name, items: [item] | null (ainda não carregado) }
 *   item = { id, name, logo, type: 'live'|'movie'|'series', ... }
 *   source.loadCategory(sectionName, cat, cb)
 *   source.loadSeries(item, cb)  -> { name, cover, plot, backdrop, year, genre, rating, cast, seasons: [{ name, episodes: [ep] }] }
 *   source.loadMovie(item, cb)   -> { name, plot, poster, backdrop, year, genre, duration, rating, director, cast }
 *   source.loadEpg(channel, cb)  -> [{ title, desc, start, end }] (agora e depois)
 *   source.urlFor(itemOrEpisode) -> URL de reprodução
 */

var ALL_ID = '__all';

// Base64 (UTF-8) usado no EPG do Xtream
function b64utf8(str) {
    if (!str) { return ''; }
    try { return decodeURIComponent(escape(window.atob(str))); } catch (e) { return String(str); }
}

// Primeiro valor não vazio
function pick() {
    for (var i = 0; i < arguments.length; i++) {
        var v = arguments[i];
        if (v !== undefined && v !== null && String(v).trim() !== '' && String(v) !== '0') { return v; }
    }
    return '';
}

function firstOf(v) { return Object.prototype.toString.call(v) === '[object Array]' ? (v[0] || '') : (v || ''); }

function yearOf(d) { var m = /(19|20)\d\d/.exec(String(d || '')); return m ? m[0] : ''; }

function fmtDuration(info) {
    var secs = Number(info.duration_secs || 0);
    if (!secs && info.duration) {
        var p = String(info.duration).split(':');
        if (p.length === 3) { secs = (+p[0]) * 3600 + (+p[1]) * 60 + (+p[2]); }
        else if (/^\d+$/.test(info.duration)) { secs = Number(info.duration) * 60; }
    }
    if (!secs && info.episode_run_time) { secs = Number(info.episode_run_time) * 60; }
    if (!secs) { return ''; }
    var h = Math.floor(secs / 3600), m = Math.round((secs % 3600) / 60);
    return h ? h + 'h ' + (m < 10 ? '0' : '') + m + 'min' : m + 'min';
}

function fmtRating(r) {
    var n = parseFloat(r);
    if (!n || isNaN(n)) { return ''; }
    if (n > 10) { n = n / 10; }
    return n.toFixed(1).replace('.', ',');
}

// Dados de filme/série vindos do provedor, no mesmo formato para as telas
function normInfo(info, fallback) {
    info = info || {}; fallback = fallback || {};
    return {
        name: pick(info.name, info.o_name, fallback.name),
        plot: pick(info.plot, info.description, fallback.plot),
        poster: pick(info.movie_image, info.cover_big, info.cover, fallback.logo),
        backdrop: pick(firstOf(info.backdrop_path), info.backdrop, info.cover_big, info.movie_image, info.cover, fallback.logo),
        year: yearOf(pick(info.releasedate, info.release_date, info.releaseDate, info.year)),
        genre: String(pick(info.genre, '')).replace(/\s*\/\s*/g, ', '),
        duration: fmtDuration(info),
        rating: fmtRating(pick(info.rating, info.rating_5based && info.rating_5based * 2, fallback.rating)),
        director: pick(info.director, ''),
        cast: pick(info.cast, info.actors, '')
    };
}

// Muitas listas M3U de provedores usam o formato Xtream nos links: aproveita a API deles para capas e sinopses
function xtreamFromUrl(url) {
    var m = /^(https?:\/\/[^\/]+)\/(live|movie|series)\/([^\/]+)\/([^\/]+)\/(\d+)(?:\.(\w+))?/i.exec(url || '');
    if (!m) { return null; }
    return { host: m[1], kind: m[2].toLowerCase(), username: decodeURIComponent(m[3]), password: decodeURIComponent(m[4]), id: m[5], ext: m[6] };
}

function xtreamFromGetPhp(url) {
    var m = /^(https?:\/\/[^\/?#]+)(?:\/[^?#]*)?\/get\.php\?(.*)$/i.exec(url || '');
    if (!m) { return null; }
    var q = {}, parts = m[2].split('&');
    for (var i = 0; i < parts.length; i++) {
        var kv = parts[i].split('=');
        try { q[decodeURIComponent(kv[0])] = decodeURIComponent(kv.slice(1).join('=').replace(/\+/g, ' ')); } catch (e) {}
    }
    return q.username && q.password ? { host: m[1], username: q.username, password: q.password } : null;
}

function xtreamApi(host, user, pass, action, extra, cb) {
    var url = String(host).replace(/\/+$/, '') + '/player_api.php?username=' + encodeURIComponent(user) +
              '&password=' + encodeURIComponent(pass);
    if (action) { url += '&action=' + action; }
    if (extra) { url += extra; }
    http('GET', url, { json: true, timeout: 60000 }, cb);
}

// EPG curto (agora / depois) de um canal Xtream
function xtreamEpg(host, user, pass, streamId, cb) {
    xtreamApi(host, user, pass, 'get_short_epg', '&stream_id=' + encodeURIComponent(streamId) + '&limit=3', function (err, data) {
        if (err || !data || !data.epg_listings) { return cb(err || new Error('sem EPG')); }
        var now = Date.now() / 1000;
        var list = data.epg_listings.map(function (e) {
            var st = Number(e.start_timestamp) || Date.parse(String(e.start).replace(' ', 'T')) / 1000;
            var en = Number(e.stop_timestamp) || Date.parse(String(e.end || e.stop).replace(' ', 'T')) / 1000;
            return { title: b64utf8(e.title), desc: b64utf8(e.description), start: st, end: en };
        }).filter(function (e) { return e.title && e.end > now; });
        cb(null, list.slice(0, 2));
    });
}

// ======================================================================= M3U
function M3USource(pl) {
    this.pl = pl;
    this.sections = { live: [], movies: [], series: [] };
}

M3USource.prototype.load = function (cb) {
    var self = this;
    http('GET', this.pl.url, { timeout: 120000 }, function (err, text) {
        if (err) { return cb(new Error('Não foi possível baixar a playlist (' + err.message + ')')); }
        if (!text || text.indexOf('#EXTINF') === -1) { return cb(new Error('O endereço informado não retornou uma playlist válida')); }
        try { self.parse(text); } catch (e) { return cb(new Error('Erro ao ler a playlist: ' + e.message)); }
        cb(null);
    });
};

M3USource.prototype.parse = function (text) {
    var lines = text.split(/\r?\n/);
    var groups = { live: {}, movies: {}, series: {} };
    var order = { live: [], movies: [], series: [] };
    var all = { live: [], movies: [], series: [] };
    var seriesIndex = {};
    var cur = null, n = 0, attrRe = /([\w-]+)="([^"]*)"/g, m;

    function group(section, name) {
        if (!groups[section][name]) {
            groups[section][name] = { id: section + ':' + name, name: name, items: [] };
            order[section].push(name);
        }
        return groups[section][name];
    }

    for (var i = 0; i < lines.length; i++) {
        var line = lines[i].trim();
        if (!line) { continue; }
        if (line.indexOf('#EXTINF') === 0) {
            cur = { attrs: {} };
            var comma = line.lastIndexOf('",');
            comma = comma >= 0 ? comma + 1 : line.indexOf(',');
            cur.name = line.substr(comma + 1).trim();
            attrRe.lastIndex = 0;
            while ((m = attrRe.exec(line)) !== null) { cur.attrs[m[1].toLowerCase()] = m[2]; }
            continue;
        }
        if (line.charAt(0) === '#') {
            if (cur && line.indexOf('#EXTGRP:') === 0 && !cur.attrs['group-title']) {
                cur.attrs['group-title'] = line.substr(8).trim();
            }
            continue;
        }
        if (!cur) { continue; }

        var url = line;
        var gname = cur.attrs['group-title'] || 'Sem categoria';
        var name = cur.name || cur.attrs['tvg-name'] || 'Sem nome';
        var logo = cur.attrs['tvg-logo'] || '';
        var type = 'live';
        if (/\/live\//i.test(url)) { type = 'live'; }
        else if (/\/series\//i.test(url)) { type = 'series'; }
        else if (/\/movie\//i.test(url) || /\.(mp4|mkv|avi|mov|m4v|webm)(\?|$)/i.test(url)) { type = 'movie'; }

        n++;
        if (type === 'live') {
            var ch = { id: 'm' + n, name: name, logo: logo, type: 'live', url: url };
            group('live', gname).items.push(ch);
            all.live.push(ch);
        } else if (type === 'movie') {
            var mv = { id: 'm' + n, name: name, logo: logo, type: 'movie', url: url };
            group('movies', gname).items.push(mv);
            all.movies.push(mv);
        } else {
            // Agrupa episódios "Nome S01 E02" em uma série
            var sm = /^(.*?)[\s._-]*S(\d{1,2})\s*E(\d{1,3})/i.exec(name);
            var sname = sm ? sm[1].trim() : name;
            var season = sm ? parseInt(sm[2], 10) : 1;
            var epn = sm ? parseInt(sm[3], 10) : 0;
            var key = gname + '|' + sname;
            var s = seriesIndex[key];
            if (!s) {
                s = seriesIndex[key] = { id: 's' + n, name: sname, logo: logo, type: 'series', _seasons: {} };
                group('series', gname).items.push(s);
                all.series.push(s);
            }
            if (!s._seasons[season]) { s._seasons[season] = []; }
            s._seasons[season].push({
                id: 'm' + n, title: name, season: season, number: epn || (s._seasons[season].length + 1),
                url: url, thumb: logo
            });
        }
        cur = null;
    }

    var self = this;
    ['live', 'movies', 'series'].forEach(function (sec) {
        var cats = order[sec].map(function (g) { return groups[sec][g]; });
        if (all[sec].length) {
            cats.unshift({ id: ALL_ID, name: sec === 'live' ? 'Todos os canais' : 'Todos', items: all[sec] });
        }
        self.sections[sec] = cats;
    });
};

M3USource.prototype.loadCategory = function (section, cat, cb) { cb(null, cat.items || []); };

M3USource.prototype.loadSeries = function (item, cb) {
    var seasons = Object.keys(item._seasons).map(Number).sort(function (a, b) { return a - b; })
        .map(function (sn) {
            var eps = item._seasons[sn].slice().sort(function (a, b) { return a.number - b.number; });
            return { name: 'Temporada ' + sn, episodes: eps };
        });
    var meta = normInfo(null, item);
    meta.cover = meta.poster;
    meta.seasons = seasons;
    cb(null, meta);
};

M3USource.prototype.urlFor = function (it) { return it.url; };

M3USource.prototype.loadMovie = function (item, cb) {
    if (item._info) { return cb(null, item._info); }
    var x = xtreamFromUrl(item.url), base = normInfo(null, item);
    if (!x || x.kind !== 'movie') { return cb(null, base); }
    xtreamApi(x.host, x.username, x.password, 'get_vod_info', '&vod_id=' + x.id, function (err, data) {
        item._info = (!err && data && data.info) ? normInfo(data.info, item) : base;
        cb(null, item._info);
    });
};

M3USource.prototype.loadEpg = function (ch, cb) {
    var x = xtreamFromUrl(ch.url);
    if (!x || x.kind !== 'live') { return cb(null, []); }
    xtreamEpg(x.host, x.username, x.password, x.id, cb);
};

// ======================================================================= Xtream Codes
function XtreamSource(pl) {
    this.pl = pl;
    this.host = String(pl.host).replace(/\/+$/, '');
    this.user = pl.username;
    this.pass = pl.password;
    this.sections = { live: [], movies: [], series: [] };
    this.account = null;
}

XtreamSource.prototype.api = function (action, extra, cb) {
    xtreamApi(this.host, this.user, this.pass, action, extra, cb);
};

XtreamSource.prototype.load = function (cb) {
    var self = this;
    this.api(null, null, function (err, info) {
        if (err) { return cb(new Error('O servidor da playlist não respondeu (' + err.message + ')')); }
        if (!info || !info.user_info || String(info.user_info.auth) !== '1') {
            return cb(new Error('Usuário ou senha da playlist inválidos'));
        }
        self.account = info.user_info;
        var pending = 3, failed = null;
        function cats(sec, action) {
            self.api(action, null, function (e, list) {
                if (e) { failed = e; }
                var arr = (list && list.length ? list : []).map(function (c) {
                    return { id: String(c.category_id), name: c.category_name, items: null };
                });
                arr.unshift({ id: ALL_ID, name: sec === 'live' ? 'Todos os canais' : 'Todos', items: null });
                self.sections[sec] = arr;
                if (--pending === 0) { cb(failed && !self.sections.live.length ? failed : null); }
            });
        }
        cats('live', 'get_live_categories');
        cats('movies', 'get_vod_categories');
        cats('series', 'get_series_categories');
    });
};

XtreamSource.prototype.loadCategory = function (section, cat, cb) {
    if (cat.items) { return cb(null, cat.items); }
    var action = { live: 'get_live_streams', movies: 'get_vod_streams', series: 'get_series' }[section];
    var extra = cat.id === ALL_ID ? '' : '&category_id=' + encodeURIComponent(cat.id);
    this.api(action, extra, function (err, list) {
        if (err) { return cb(err); }
        list = list && list.length ? list : [];
        cat.items = list.map(function (s) {
            if (section === 'live') {
                return { id: 'l' + s.stream_id, sid: s.stream_id, name: s.name, logo: s.stream_icon, type: 'live', num: s.num };
            }
            if (section === 'movies') {
                return { id: 'v' + s.stream_id, sid: s.stream_id, name: s.name, logo: s.stream_icon || s.cover, type: 'movie',
                         ext: s.container_extension || 'mp4', rating: s.rating, year: yearOf(s.year || s.releasedate) };
            }
            return { id: 's' + s.series_id, sid: s.series_id, name: s.name, logo: s.cover, type: 'series',
                     plot: s.plot, rating: s.rating, _raw: s };
        });
        cb(null, cat.items);
    });
};

XtreamSource.prototype.loadSeries = function (item, cb) {
    this.api('get_series_info', '&series_id=' + encodeURIComponent(item.sid), function (err, data) {
        if (err) { return cb(err); }
        if (!data || !data.episodes) { return cb(new Error('Série sem episódios')); }
        var info = data.info || {};
        var eps = data.episodes;
        var seasons = Object.keys(eps).sort(function (a, b) { return Number(a) - Number(b); }).map(function (sn) {
            return {
                name: 'Temporada ' + sn,
                episodes: (eps[sn] || []).map(function (e) {
                    var ei = e.info || {};
                    return {
                        id: 'e' + e.id, sid: e.id, ext: e.container_extension || 'mp4',
                        title: e.title, season: Number(sn), number: Number(e.episode_num) || 0,
                        thumb: ei.movie_image || ei.cover_big || info.cover, plot: ei.plot || ei.description || '',
                        duration: fmtDuration(ei), rating: fmtRating(ei.rating)
                    };
                }).sort(function (a, b) { return a.number - b.number; })
            };
        });
        var meta = normInfo(info, item._raw ? normInfo(item._raw, item) : item);
        meta.cover = meta.poster;
        meta.seasons = seasons;
        cb(null, meta);
    });
};

XtreamSource.prototype.loadMovie = function (item, cb) {
    if (item._info) { return cb(null, item._info); }
    this.api('get_vod_info', '&vod_id=' + encodeURIComponent(item.sid), function (err, data) {
        if (err || !data || !data.info || Object.prototype.toString.call(data.info) === '[object Array]') {
            return cb(null, normInfo(null, item));   // sem detalhes: mostra o básico
        }
        if (data.movie_data && data.movie_data.container_extension) { item.ext = data.movie_data.container_extension; }
        item._info = normInfo(data.info, item);
        cb(null, item._info);
    });
};

XtreamSource.prototype.loadEpg = function (ch, cb) {
    xtreamEpg(this.host, this.user, this.pass, ch.sid, cb);
};

XtreamSource.prototype.urlFor = function (it) {
    var base = this.host + '/';
    var cred = encodeURIComponent(this.user) + '/' + encodeURIComponent(this.pass) + '/';
    if (it.type === 'live') {
        // AVPlay (TV) toca MPEG-TS direto; o <video> do navegador precisa de HLS
        return base + 'live/' + cred + it.sid + (Engine.usingAVPlay() ? '.ts' : '.m3u8');
    }
    if (it.type === 'movie') { return base + 'movie/' + cred + it.sid + '.' + it.ext; }
    return base + 'series/' + cred + it.sid + '.' + it.ext;   // episódio
};

function createSource(pl) {
    if (pl.kind === 'xtream') { return new XtreamSource(pl); }
    var x = xtreamFromGetPhp(pl.url);
    if (x) {
        var src = new XtreamSource({ host: x.host, username: x.username, password: x.password });
        src.fallback = function () { return new M3USource(pl); };   // se a API não responder, lê a lista normalmente
        return src;
    }
    return new M3USource(pl);
}
