/* ============================================================================
   util.js — общие мелочи. Загружается первым, ни от чего не зависит.
   ========================================================================== */

window.MLP = window.MLP || {};

(function (MLP) {
  'use strict';

  const U = {};

  /* ---------- DOM ---------- */

  U.$  = (sel, root) => (root || document).querySelector(sel);
  U.$$ = (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel));

  /**
   * Создать элемент.
   *   el('div.card', {onclick: fn}, 'текст', el('span', 'ещё'))
   * Селектор поддерживает tag, .class (можно несколько) и #id.
   */
  U.el = function (spec, ...rest) {
    const m = /^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i.exec(spec);
    if (!m) throw new Error('el: не понял селектор "' + spec + '"');
    const node = document.createElement(m[1] || 'div');
    (m[2].match(/[.#][\w-]+/g) || []).forEach(t => {
      if (t[0] === '.') node.classList.add(t.slice(1));
      else node.id = t.slice(1);
    });

    let children = rest;
    if (rest.length && rest[0] && typeof rest[0] === 'object' &&
        !(rest[0] instanceof Node) && !Array.isArray(rest[0])) {
      const attrs = rest[0];
      children = rest.slice(1);
      for (const k in attrs) {
        const v = attrs[k];
        if (v === null || v === undefined || v === false) continue;
        if (k === 'html') node.innerHTML = v;
        else if (k === 'text') node.textContent = v;
        else if (k === 'dataset') Object.assign(node.dataset, v);
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
        else node.setAttribute(k, v === true ? '' : v);
      }
    }

    const add = c => {
      if (c === null || c === undefined || c === false) return;
      if (Array.isArray(c)) return c.forEach(add);
      node.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
    };
    children.forEach(add);
    return node;
  };

  U.clear = function (node) { while (node.firstChild) node.removeChild(node.firstChild); return node; };

  U.esc = function (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };

  /* ---------- MathJax ---------- */

  let typesetQueue = Promise.resolve();

  /** Прогнать MathJax по узлу. Безопасно вызывать до загрузки библиотеки. */
  U.typeset = function (node) {
    typesetQueue = typesetQueue.then(() => {
      if (!window.MathJax || !window.MathJax.typesetPromise) return null;
      try {
        if (window.MathJax.typesetClear) window.MathJax.typesetClear([node]);
        return window.MathJax.typesetPromise([node]);
      } catch (e) {
        console.warn('MathJax:', e);
        return null;
      }
    }).catch(e => { console.warn('MathJax:', e); });
    return typesetQueue;
  };

  U.mathReady = function () {
    if (window.MathJax && window.MathJax.startup && window.MathJax.startup.promise) {
      return window.MathJax.startup.promise;
    }
    return new Promise(res => {
      let n = 0;
      const t = setInterval(() => {
        if (window.MathJax && window.MathJax.startup && window.MathJax.startup.promise) {
          clearInterval(t);
          window.MathJax.startup.promise.then(res, res);
        } else if (++n > 120) { clearInterval(t); res(); }
      }, 100);
    });
  };

  /* ---------- Подсветка Python ---------- */

  const PY_KW = new Set(['and','as','assert','async','await','break','class','continue','def','del',
    'elif','else','except','finally','for','from','global','if','import','in','is','lambda','nonlocal',
    'not','or','pass','raise','return','try','while','with','yield','True','False','None','match','case']);

  const PY_BI = new Set(['abs','all','any','bool','dict','enumerate','float','int','len','list','max',
    'min','print','range','round','set','sorted','str','sum','tuple','type','zip','isinstance','input',
    'map','filter','reversed','open','format','repr','divmod','pow','np','pd','plt']);

  /**
   * Подсветка Python в HTML. Токенизатор простой, но честный:
   * комментарии и строки вырезаются первыми, поэтому ключевое слово
   * внутри строки не подсветится.
   */
  U.highlightPython = function (src) {
    const RE = /("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(#[^\n]*)|(\b\d+\.?\d*(?:[eE][-+]?\d+)?\b)|([A-Za-z_]\w*)|([+\-*/=<>!%&|^~@]+)/g;
    let out = '';
    let last = 0;
    let m;
    while ((m = RE.exec(src)) !== null) {
      out += U.esc(src.slice(last, m.index));
      last = RE.lastIndex;
      const t = m[0];
      if (m[1])      out += '<span class="tok-str">' + U.esc(t) + '</span>';
      else if (m[2]) out += '<span class="tok-com">' + U.esc(t) + '</span>';
      else if (m[3]) out += '<span class="tok-num">' + U.esc(t) + '</span>';
      else if (m[4]) {
        if (PY_KW.has(t))      out += '<span class="tok-kw">' + t + '</span>';
        else if (PY_BI.has(t)) out += '<span class="tok-bi">' + t + '</span>';
        else if (src[RE.lastIndex] === '(') out += '<span class="tok-fn">' + t + '</span>';
        else out += U.esc(t);
      }
      else if (m[5]) out += '<span class="tok-op">' + U.esc(t) + '</span>';
    }
    out += U.esc(src.slice(last));
    return out;
  };

  /* ---------- Уведомления ---------- */

  U.toast = function (msg, kind, ms) {
    const host = U.$('#toasts');
    if (!host) return;
    const t = U.el('div.toast' + (kind ? '.toast--' + kind : ''), { text: msg });
    host.appendChild(t);
    setTimeout(() => {
      t.style.transition = 'opacity .2s';
      t.style.opacity = '0';
      setTimeout(() => t.remove(), 220);
    }, ms || 3600);
  };

  /* ---------- Модальное окно ---------- */

  U.modal = function (title, bodyNode) {
    const box = U.$('#modal');
    U.$('#modalTitle').textContent = title;
    const body = U.clear(U.$('#modalBody'));
    if (typeof bodyNode === 'string') body.innerHTML = bodyNode;
    else if (bodyNode) body.appendChild(bodyNode);
    box.hidden = false;
    return body;
  };

  U.closeModal = function () { U.$('#modal').hidden = true; };

  /* ---------- Числа ---------- */

  /**
   * Разобрать ответ пользователя в число.
   * Терпит запятую как разделитель, дроби «3/4», корни «sqrt(2)»,
   * пробелы-разделители разрядов и знак.
   * Возвращает NaN, если разобрать не удалось.
   */
  U.parseNumber = function (raw) {
    if (raw == null) return NaN;
    let s = String(raw).trim().toLowerCase();
    if (!s) return NaN;
    s = s.replace(/\s+/g, '').replace(/,/g, '.').replace(/−/g, '-');
    if (s === 'pi' || s === 'π') return Math.PI;
    if (s === 'e') return Math.E;

    const frac = /^(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)$/.exec(s);
    if (frac) return parseFloat(frac[1]) / parseFloat(frac[2]);

    const sq = /^(-?\d+(?:\.\d+)?)?(?:\*)?(?:sqrt|√)\(?(\d+(?:\.\d+)?)\)?$/.exec(s);
    if (sq) return (sq[1] ? parseFloat(sq[1]) : 1) * Math.sqrt(parseFloat(sq[2]));

    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  };

  U.near = function (a, b, tol) {
    if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
    const t = (tol === undefined || tol === null) ? 1e-6 : tol;
    return Math.abs(a - b) <= t + t * Math.abs(b);
  };

  U.fmt = function (x, digits) {
    if (!Number.isFinite(x)) return '—';
    const d = digits === undefined ? 3 : digits;
    if (Math.abs(x) >= 1e5 || (Math.abs(x) < 1e-4 && x !== 0)) return x.toExponential(d);
    return String(Math.round(x * 10 ** d) / 10 ** d);
  };

  U.mmss = function (sec) {
    const s = Math.max(0, Math.floor(sec));
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  };

  U.plural = function (n, one, few, many) {
    const a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b > 1 && b < 5) return few;
    if (b === 1) return one;
    return many;
  };

  /* ---------- Прочее ---------- */

  U.download = function (filename, text) {
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const a = U.el('a', { href: URL.createObjectURL(blob), download: filename });
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  };

  U.readFile = function (file) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.onerror = () => rej(r.error);
      r.readAsText(file, 'utf-8');
    });
  };

  U.debounce = function (fn, ms) {
    let t;
    return function (...a) { clearTimeout(t); t = setTimeout(() => fn.apply(this, a), ms); };
  };

  /** Табуляция в textarea вставляет 4 пробела вместо ухода фокуса. */
  U.tabInTextarea = function (ta) {
    ta.addEventListener('keydown', e => {
      if (e.key !== 'Tab') return;
      e.preventDefault();
      const s = ta.selectionStart, en = ta.selectionEnd, v = ta.value;
      if (s === en) {
        ta.value = v.slice(0, s) + '    ' + v.slice(en);
        ta.selectionStart = ta.selectionEnd = s + 4;
      } else {
        const a = v.lastIndexOf('\n', s - 1) + 1;
        const block = v.slice(a, en);
        const shifted = e.shiftKey
          ? block.replace(/^ {1,4}/gm, '')
          : block.replace(/^/gm, '    ');
        ta.value = v.slice(0, a) + shifted + v.slice(en);
        ta.selectionStart = a;
        ta.selectionEnd = a + shifted.length;
      }
      ta.dispatchEvent(new Event('input'));
    });
  };

  MLP.util = U;
})(window.MLP);
