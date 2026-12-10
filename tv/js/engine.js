/*
 * Motor de reprodução.
 * Na TV usa o AVPlay da Samsung (toca HLS, MPEG-TS, MP4, MKV e é o player recomendado para IPTV).
 * No navegador do PC cai para o <video> HTML5, só para testes.
 * Tempos sempre em segundos para fora deste arquivo.
 */
var Engine = {
    handlers: {},
    av: null,
    video: null,
    mode: null,          // 'avplay' | 'html5'
    pollTimer: null,
    lastDuration: 0,

    init: function (handlers) {
        this.handlers = handlers;
        this.video = $('video');
        try {
            if (window.webapis && webapis.avplay) { this.av = webapis.avplay; }
        } catch (e) { this.av = null; }
        this.mode = this.av ? 'avplay' : 'html5';

        var self = this, v = this.video;
        if (this.mode === 'html5') {
            v.addEventListener('waiting', function () { self.emit('buffering', true); });
            v.addEventListener('playing', function () { self.emit('buffering', false); self.emit('playing'); });
            v.addEventListener('canplay', function () { self.emit('buffering', false); });
            v.addEventListener('loadedmetadata', function () { self.emit('ready'); });
            v.addEventListener('timeupdate', function () { self.emit('time'); });
            v.addEventListener('ended', function () { self.emit('ended'); });
            v.addEventListener('error', function () {
                if (v.getAttribute('src')) { self.emit('error', 'Não foi possível reproduzir este conteúdo.'); }
            });
        }
    },

    usingAVPlay: function () { return Engine.mode === 'avplay'; },

    emit: function (name, arg) { if (this.handlers[name]) { this.handlers[name](arg); } },

    open: function (url, startSec, isLive) {
        this.stop();
        var self = this;
        this.lastDuration = 0;
        this.emit('buffering', true);

        if (this.mode === 'html5') {
            this.video.style.display = 'block';
            this.video.src = url;
            this.video.load();
            if (startSec) {
                var seekOnce = function () {
                    self.video.removeEventListener('loadedmetadata', seekOnce);
                    try { self.video.currentTime = startSec; } catch (e) {}
                };
                this.video.addEventListener('loadedmetadata', seekOnce);
            }
            var p = this.video.play();
            if (p && p.catch) { p.catch(function () {}); }
            return;
        }

        // ---------- AVPlay ----------
        document.body.className = 'avplay-on';
        var av = this.av;
        try {
            av.open(url);
            av.setDisplayRect(0, 0, 1920, 1080);
            av.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX');
            av.setListener({
                onbufferingstart: function () { self.emit('buffering', true); },
                onbufferingcomplete: function () { self.emit('buffering', false); },
                oncurrentplaytime: function () { self.emit('time'); },
                onstreamcompleted: function () { self.emit('ended'); },
                onerror: function (e) { self.emit('error', 'Erro na reprodução (' + e + ').'); },
                onevent: function () {}
            });
            if (isLive) {
                try { av.setTimeoutForBuffering(20); } catch (e) {}
            }
            av.prepareAsync(function () {
                self.emit('ready');
                if (startSec) {
                    av.seekTo(Math.floor(startSec * 1000), function () {}, function () {});
                }
                av.play();
                self.emit('buffering', false);
                self.emit('playing');
                clearInterval(self.pollTimer);
                self.pollTimer = setInterval(function () { self.emit('time'); }, 1000);
            }, function (e) {
                self.emit('error', 'Não foi possível abrir este conteúdo (' + e + ').');
            });
        } catch (e) {
            this.emit('error', 'Não foi possível abrir este conteúdo (' + (e.message || e) + ').');
        }
    },

    stop: function () {
        clearInterval(this.pollTimer);
        if (this.mode === 'html5') {
            if (this.video.getAttribute('src')) {
                this.video.pause();
                this.video.removeAttribute('src');
                this.video.load();
            }
            this.video.style.display = 'none';
            return;
        }
        try {
            var st = this.av.getState();
            if (st !== 'NONE' && st !== 'IDLE') { this.av.stop(); }
            if (st !== 'NONE') { this.av.close(); }
        } catch (e) {}
        document.body.className = '';
    },

    play: function () {
        if (this.mode === 'html5') { var p = this.video.play(); if (p && p.catch) { p.catch(function () {}); } }
        else { try { this.av.play(); } catch (e) {} }
    },

    pause: function () {
        if (this.mode === 'html5') { this.video.pause(); }
        else { try { this.av.pause(); } catch (e) {} }
    },

    isPaused: function () {
        if (this.mode === 'html5') { return this.video.paused; }
        try { return this.av.getState() === 'PAUSED'; } catch (e) { return false; }
    },

    currentTime: function () {
        if (this.mode === 'html5') { return this.video.currentTime || 0; }
        try { return this.av.getCurrentTime() / 1000; } catch (e) { return 0; }
    },

    duration: function () {
        if (this.mode === 'html5') {
            var d = this.video.duration;
            return (d && isFinite(d)) ? d : 0;
        }
        try {
            if (!this.lastDuration) { this.lastDuration = this.av.getDuration() / 1000; }
        } catch (e) {}
        return this.lastDuration || 0;
    },

    seek: function (sec) {
        sec = Math.max(0, sec);
        var d = this.duration();
        if (d) { sec = Math.min(sec, d - 1); }
        if (this.mode === 'html5') { try { this.video.currentTime = sec; } catch (e) {} return; }
        try { this.av.seekTo(Math.floor(sec * 1000), function () {}, function () {}); } catch (e) {}
    },

    bufferedEnd: function () {
        if (this.mode === 'html5' && this.video.buffered.length) {
            return this.video.buffered.end(this.video.buffered.length - 1);
        }
        return 0;
    }
};
