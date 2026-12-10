/*
 * Lista/grade virtual: só cria os elementos visíveis na tela e reaproveita ao rolar.
 * Aguenta listas com dezenas de milhares de itens sem travar a TV.
 *
 * opts: { cols, rows, cellW, cellH, cellClass, render(cellEl, item, index), empty }
 */
function VList(container, opts) {
    this.box = container;
    this.cols = opts.cols || 1;
    this.rows = opts.rows;
    this.cellW = opts.cellW;
    this.cellH = opts.cellH;
    this.render = opts.render;
    this.emptyText = opts.empty || 'Nada aqui.';
    this.items = [];
    this.index = 0;
    this.top = 0;          // primeira linha visível
    this.active = false;
    this.cells = [];

    container.innerHTML = '';
    container.className += ' vlist';
    for (var i = 0; i < this.cols * this.rows; i++) {
        var c = el('div', opts.cellClass || 'cell');
        c.style.left = (i % this.cols) * this.cellW + 'px';
        c.style.top = Math.floor(i / this.cols) * this.cellH + 'px';
        c.style.display = 'none';
        container.appendChild(c);
        this.cells.push(c);
    }
    this.emptyEl = el('div', 'vlist-empty');
    container.appendChild(this.emptyEl);
    this.scrollbar = el('div', 'vlist-scroll');
    this.thumb = el('div', 'vlist-thumb');
    this.scrollbar.appendChild(this.thumb);
    container.appendChild(this.scrollbar);
}

VList.prototype.setItems = function (items, index, emptyText) {
    this.items = items || [];
    if (emptyText) { this.emptyText = emptyText; }
    this.index = clamp(index || 0, 0, Math.max(0, this.items.length - 1));
    this.top = 0;
    this.ensureVisible();
    this.draw();
};

VList.prototype.setActive = function (on) { this.active = on; this.draw(); };

VList.prototype.current = function () { return this.items[this.index]; };

VList.prototype.ensureVisible = function () {
    var row = Math.floor(this.index / this.cols);
    if (row < this.top) { this.top = row; }
    if (row >= this.top + this.rows) { this.top = row - this.rows + 1; }
};

/* Move o foco. Retorna false se bateu na borda (para a tela trocar de zona). */
VList.prototype.move = function (code) {
    var n = this.items.length, i = this.index, cols = this.cols;
    if (!n) { return false; }
    switch (code) {
        case KEY.LEFT:
            if (cols === 1 || i % cols === 0) { return false; }
            i--; break;
        case KEY.RIGHT:
            if (cols === 1 || i % cols === cols - 1 || i === n - 1) { return false; }
            i++; break;
        case KEY.UP:
            if (i - cols < 0) { return false; }
            i -= cols; break;
        case KEY.DOWN:
            if (i + cols > n - 1) {
                // última linha incompleta: vai para o último item
                if (Math.floor(i / cols) < Math.floor((n - 1) / cols)) { i = n - 1; break; }
                return false;
            }
            i += cols; break;
        case KEY.CH_UP:   // página acima
            if (i === 0) { return false; }
            i = Math.max(0, i - cols * this.rows); break;
        case KEY.CH_DOWN: // página abaixo
            if (i === n - 1) { return false; }
            i = Math.min(n - 1, i + cols * this.rows); break;
        default:
            return false;
    }
    this.index = i;
    this.ensureVisible();
    this.draw();
    return true;
};

VList.prototype.draw = function () {
    var start = this.top * this.cols;
    for (var k = 0; k < this.cells.length; k++) {
        var idx = start + k, c = this.cells[k];
        if (idx < this.items.length) {
            c.style.display = '';   // volta ao display do CSS (flex/block)
            this.render(c, this.items[idx], idx);
            var cls = c.className.replace(/\s*(focused|selected)/g, '');
            if (idx === this.index) { cls += this.active ? ' focused' : ' selected'; }
            c.className = cls;
        } else {
            c.style.display = 'none';
        }
    }
    this.emptyEl.style.display = this.items.length ? 'none' : 'block';
    this.emptyEl.textContent = this.emptyText;

    var totalRows = Math.ceil(this.items.length / this.cols);
    if (totalRows > this.rows) {
        var h = this.rows * this.cellH;
        this.scrollbar.style.display = 'block';
        this.scrollbar.style.height = h + 'px';
        var th = Math.max(40, h * this.rows / totalRows);
        this.thumb.style.height = th + 'px';
        this.thumb.style.top = ((h - th) * this.top / (totalRows - this.rows)) + 'px';
    } else {
        this.scrollbar.style.display = 'none';
    }
};
