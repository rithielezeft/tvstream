/*
 * Gerador de QR Code mínimo (modo byte, correção M, versões 1 a 6 = até 106 bytes).
 * Baseado no algoritmo de referência do padrão ISO 18004. ES5, sem dependências.
 */
var QR = (function () {
    'use strict';
    // versão: [total de codewords, ec por bloco, nº de blocos, posições de alinhamento]
    var TABLE = [null,
        [26, 10, 1, []], [44, 16, 1, [6, 18]], [70, 26, 1, [6, 22]],
        [100, 18, 2, [6, 26]], [134, 24, 2, [6, 30]], [172, 16, 4, [6, 34]]];

    function gfMul(x, y) {
        var z = 0;
        for (var i = 7; i >= 0; i--) {
            z = (z << 1) ^ ((z >>> 7) * 0x11D);
            z ^= ((y >>> i) & 1) * x;
        }
        return z & 0xFF;
    }

    function rsDivisor(degree) {
        var r = [], i, j, root = 1;
        for (i = 0; i < degree - 1; i++) { r.push(0); }
        r.push(1);
        for (i = 0; i < degree; i++) {
            for (j = 0; j < r.length; j++) {
                r[j] = gfMul(r[j], root);
                if (j + 1 < r.length) { r[j] ^= r[j + 1]; }
            }
            root = gfMul(root, 0x02);
        }
        return r;
    }

    function rsRemainder(data, divisor) {
        var r = divisor.map(function () { return 0; });
        for (var k = 0; k < data.length; k++) {
            var factor = data[k] ^ r.shift();
            r.push(0);
            for (var i = 0; i < divisor.length; i++) { r[i] ^= gfMul(divisor[i], factor); }
        }
        return r;
    }


    // células do formato (para reservar) — mesmas coordenadas usadas em drawFormat
    function formatCells(size) {
        var c = [], i;
        for (i = 0; i <= 5; i++) { c.push([8, i]); }
        c.push([8, 7], [8, 8], [7, 8]);
        for (i = 9; i < 15; i++) { c.push([14 - i, 8]); }
        for (i = 0; i < 8; i++) { c.push([size - 1 - i, 8]); }
        for (i = 8; i < 15; i++) { c.push([8, size - 15 + i]); }
        c.push([8, size - 8]);
        return c;
    }

    function drawFormat(m, size, mask) {
        var fmt = (0 << 3) | mask, rem = fmt, i;   // nível M = 00
        for (i = 0; i < 10; i++) { rem = (rem << 1) ^ ((rem >>> 9) * 0x537); }
        var fb = ((fmt << 10) | rem) ^ 0x5412;
        function b(n) { return ((fb >>> n) & 1) !== 0; }
        for (i = 0; i <= 5; i++) { m[i][8] = b(i); }
        m[7][8] = b(6); m[8][8] = b(7); m[8][7] = b(8);
        for (i = 9; i < 15; i++) { m[8][14 - i] = b(i); }
        for (i = 0; i < 8; i++) { m[8][size - 1 - i] = b(i); }
        for (i = 8; i < 15; i++) { m[size - 15 + i][8] = b(i); }
        m[size - 8][8] = true;
    }

    // Pontuação de penalidade do padrão (regras 1 a 4)
    function penalty(m, size) {
        var score = 0, x, y, dark = 0;
        function lines(get) {
            for (var a = 0; a < size; a++) {
                var run = 1, s = '';
                for (var b = 0; b < size; b++) {
                    var v = get(a, b);
                    s += v ? '1' : '0';
                    if (b > 0) {
                        if (v === get(a, b - 1)) { run++; }
                        else { if (run >= 5) { score += run - 2; } run = 1; }
                    }
                }
                if (run >= 5) { score += run - 2; }
                var re = /(?=(10111010000|00001011101))/g;
                while (re.exec(s)) { score += 40; re.lastIndex++; }
            }
        }
        lines(function (a, b) { return m[a][b]; });
        lines(function (a, b) { return m[b][a]; });
        for (y = 0; y < size - 1; y++) {
            for (x = 0; x < size - 1; x++) {
                var c = m[y][x];
                if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) { score += 3; }
            }
        }
        for (y = 0; y < size; y++) { for (x = 0; x < size; x++) { if (m[y][x]) { dark++; } } }
        var total = size * size;
        score += Math.floor(Math.abs(dark * 20 - total * 10) / total) * 10;
        return score;
    }

    function utf8(str) {
        var out = [], s = unescape(encodeURIComponent(str));
        for (var i = 0; i < s.length; i++) { out.push(s.charCodeAt(i)); }
        return out;
    }

    function encode(text) {
        var bytes = utf8(text), ver, t;
        for (ver = 1; ver <= 6; ver++) {
            t = TABLE[ver];
            if (bytes.length + 2 <= t[0] - t[1] * t[2]) { break; }
        }
        if (ver > 6) { throw new Error('Texto longo demais para o QR'); }
        var total = t[0], ecLen = t[1], nBlocks = t[2], dataLen = total - ecLen * nBlocks;
        var size = ver * 4 + 17;

        // ---- bits de dados
        var bits = [];
        function put(val, len) { for (var i = len - 1; i >= 0; i--) { bits.push((val >>> i) & 1); } }
        put(4, 4); put(bytes.length, 8);
        bytes.forEach(function (b) { put(b, 8); });
        put(0, Math.min(4, dataLen * 8 - bits.length));
        while (bits.length % 8) { bits.push(0); }
        var data = [];
        for (var i = 0; i < bits.length; i += 8) {
            var v = 0;
            for (var k = 0; k < 8; k++) { v = (v << 1) | bits[i + k]; }
            data.push(v);
        }
        for (var pad = 0xEC; data.length < dataLen; pad ^= 0xEC ^ 0x11) { data.push(pad); }

        // ---- blocos + correção de erros + intercalação
        var nShort = nBlocks - total % nBlocks, shortLen = Math.floor(total / nBlocks);
        var div = rsDivisor(ecLen), blocks = [], pos = 0;
        for (i = 0; i < nBlocks; i++) {
            var dat = data.slice(pos, pos + shortLen - ecLen + (i < nShort ? 0 : 1));
            pos += dat.length;
            var ecc = rsRemainder(dat, div);
            if (i < nShort) { dat.push(0); }
            blocks.push(dat.concat(ecc));
        }
        var final = [];
        for (i = 0; i < blocks[0].length; i++) {
            for (var b = 0; b < blocks.length; b++) {
                if (i !== shortLen - ecLen || b >= nShort) { final.push(blocks[b][i]); }
            }
        }

        // ---- matriz
        var m = [], fn = [];
        for (i = 0; i < size; i++) { m.push([]); fn.push([]); for (k = 0; k < size; k++) { m[i].push(false); fn[i].push(false); } }
        function set(x, y, dark) { m[y][x] = dark; fn[y][x] = true; }

        for (i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
        [[3, 3], [size - 4, 3], [3, size - 4]].forEach(function (c) {
            for (var dy = -4; dy <= 4; dy++) {
                for (var dx = -4; dx <= 4; dx++) {
                    var d = Math.max(Math.abs(dx), Math.abs(dy)), x = c[0] + dx, y = c[1] + dy;
                    if (x >= 0 && x < size && y >= 0 && y < size) { set(x, y, d !== 2 && d !== 4); }
                }
            }
        });
        var al = t[3];
        for (i = 0; i < al.length; i++) {
            for (k = 0; k < al.length; k++) {
                if ((i === 0 && k === 0) || (i === 0 && k === al.length - 1) || (i === al.length - 1 && k === 0)) { continue; }
                for (var ay = -2; ay <= 2; ay++) {
                    for (var ax = -2; ax <= 2; ax++) {
                        set(al[i] + ax, al[k] + ay, Math.max(Math.abs(ax), Math.abs(ay)) !== 1);
                    }
                }
            }
        }

        // posições dos dados em zigue-zague (iguais para todas as máscaras)
        var cells = [];
        for (var right = size - 1; right >= 1; right -= 2) {
            if (right === 6) { right = 5; }
            for (var vert = 0; vert < size; vert++) {
                for (var j = 0; j < 2; j++) {
                    var x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - vert : vert;
                    if (!fn[y][x]) { cells.push([x, y]); }
                }
            }
        }
        // reserva a área do formato antes de posicionar dados
        var fmtCells = formatCells(size);
        var reserved = {};
        fmtCells.forEach(function (c) { reserved[c[0] + ',' + c[1]] = true; });
        cells = cells.filter(function (c) { return !reserved[c[0] + ',' + c[1]]; });

        var MASKS = [
            function (x, y) { return (x + y) % 2 === 0; },
            function (x, y) { return y % 2 === 0; },
            function (x, y) { return x % 3 === 0; },
            function (x, y) { return (x + y) % 3 === 0; },
            function (x, y) { return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; },
            function (x, y) { return x * y % 2 + x * y % 3 === 0; },
            function (x, y) { return (x * y % 2 + x * y % 3) % 2 === 0; },
            function (x, y) { return ((x + y) % 2 + x * y % 3) % 2 === 0; }
        ];

        var best = null, bestScore = Infinity;
        for (var mask = 0; mask < 8; mask++) {
            var mm = m.map(function (row) { return row.slice(); });
            for (var ci = 0; ci < cells.length; ci++) {
                var cx = cells[ci][0], cy = cells[ci][1];
                var bit = ci < final.length * 8 ? ((final[ci >>> 3] >>> (7 - (ci & 7))) & 1) === 1 : false;
                mm[cy][cx] = bit !== MASKS[mask](cx, cy);
            }
            drawFormat(mm, size, mask);
            var sc = penalty(mm, size);
            if (sc < bestScore) { bestScore = sc; best = mm; }
        }
        m = best;
        return m;
    }

    /* Desenha num <canvas> com margem branca */
    function draw(canvas, text, px) {
        var m = encode(text), n = m.length, quiet = 3, cell = Math.floor(px / (n + quiet * 2));
        var dim = cell * (n + quiet * 2);
        canvas.width = dim; canvas.height = dim;
        var ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, dim, dim);
        ctx.fillStyle = '#000';
        for (var y = 0; y < n; y++) {
            for (var x = 0; x < n; x++) {
                if (m[y][x]) { ctx.fillRect((x + quiet) * cell, (y + quiet) * cell, cell, cell); }
            }
        }
    }

    return { encode: encode, draw: draw };
})();
if (typeof module !== 'undefined') { module.exports = QR; }
