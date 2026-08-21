/* ============================================================================
   python.js — настоящий Python в браузере через Pyodide.

   Стратегия загрузки — гибридная:
     • ядро Pyodide + numpy (~17 МБ) тянутся при первом запуске кода;
     • тяжёлые пакеты (scikit-learn и его scipy, суммарно ещё ~70 МБ)
       грузятся только когда урок их явно просит, и только по кнопке.

   Всё скачанное кэшируется браузером, поэтому платим один раз.
   ========================================================================== */

(function (MLP) {
  'use strict';

  const PYODIDE_VERSION = '0.26.4';
  const CDN = 'https://cdn.jsdelivr.net/pyodide/v' + PYODIDE_VERSION + '/full/';

  // Пакеты, которые тянут за собой десятки мегабайт.
  const HEAVY = { 'scikit-learn': 70, 'scipy': 40, 'pandas': 12, 'matplotlib': 15, 'sympy': 12 };

  const P = {
    pyodide: null,
    state: 'idle',            // idle | loading | ready | error
    loaded: new Set(),        // уже установленные пакеты
    _boot: null,
    _listeners: []
  };

  function setState(state, text) {
    P.state = state;
    P._listeners.forEach(fn => { try { fn(state, text); } catch (e) { console.error(e); } });
  }

  P.onStatus = function (fn) { P._listeners.push(fn); fn(P.state, null); };

  P.isHeavy = function (pkgs) {
    return (pkgs || []).some(p => HEAVY[p] !== undefined && !P.loaded.has(p));
  };

  P.weightMb = function (pkgs) {
    return (pkgs || []).reduce((sum, p) => sum + (P.loaded.has(p) ? 0 : (HEAVY[p] || 0)), 0);
  };

  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = res;
      s.onerror = () => rej(new Error('Не удалось загрузить ' + src +
        '. Проверь интернет — Pyodide тянется с CDN.'));
      document.head.appendChild(s);
    });
  }

  /** Поднять интерпретатор. Идемпотентно: повторные вызовы ждут первый. */
  P.boot = function (onProgress) {
    if (P.pyodide) return Promise.resolve(P.pyodide);
    if (P._boot) return P._boot;

    const say = m => { setState('loading', m); if (onProgress) onProgress(m); };

    P._boot = (async () => {
      say('Загружаю интерпретатор Python (~10 МБ)…');
      if (!window.loadPyodide) await loadScript(CDN + 'pyodide.js');

      const pyodide = await window.loadPyodide({
        indexURL: CDN,
        stdout: t => console.log('[py]', t),
        stderr: t => console.warn('[py]', t)
      });

      P.pyodide = pyodide;
      say('Интерпретатор готов.');
      setState('ready', 'Python готов');
      return pyodide;
    })();

    P._boot.catch(e => {
      P._boot = null;
      setState('error', e.message);
    });
    return P._boot;
  };

  /** Доустановить пакеты. */
  P.ensure = async function (packages, onProgress) {
    const pyodide = await P.boot(onProgress);
    const need = (packages || []).filter(p => !P.loaded.has(p));
    if (!need.length) return pyodide;

    const say = m => { setState('loading', m); if (onProgress) onProgress(m); };
    const mb = P.weightMb(need);
    say('Устанавливаю ' + need.join(', ') + (mb ? ' (~' + mb + ' МБ)' : '') + '…');

    await pyodide.loadPackage(need, {
      messageCallback: m => { if (onProgress) onProgress(m); },
      errorCallback: m => console.warn('[pyodide]', m)
    });

    need.forEach(p => P.loaded.add(p));
    setState('ready', 'Python готов · ' + Array.from(P.loaded).join(', '));
    return pyodide;
  };

  /* ---------- пространства имён ---------- */

  const namespaces = {};

  function ns(pyodide, id) {
    if (!id) return pyodide.runPython('dict()');
    if (!namespaces[id]) namespaces[id] = pyodide.runPython('dict()');
    return namespaces[id];
  }

  P.resetNamespace = function (id) {
    if (namespaces[id]) {
      try { namespaces[id].destroy(); } catch (e) { /* уже уничтожено */ }
      delete namespaces[id];
    }
  };

  /* ---------- выполнение ---------- */

  function trimTraceback(msg) {
    // Из питоновского traceback ученику полезны последние строки,
    // а не кишки самого Pyodide.
    const lines = String(msg).split('\n');
    const start = lines.findIndex(l => /^Traceback/.test(l));
    if (start === -1) return String(msg).trim();
    const kept = lines.slice(start).filter(l =>
      !/pyodide|_pyodide|importlib\._bootstrap|<exec>/.test(l) || /^\s*File "<exec>"/.test(l)
    );
    return kept.join('\n').trim();
  }

  /**
   * Выполнить код.
   * @param {string} source
   * @param {object} opts {packages, namespace, onProgress}
   * @returns {{ok:boolean, out:string, error:string|null}}
   */
  P.run = async function (source, opts) {
    opts = opts || {};
    const pyodide = await P.ensure(opts.packages || [], opts.onProgress);

    let buf = '';
    const push = t => { buf += t; if (!/\n$/.test(t)) buf += '\n'; };

    pyodide.setStdout({ batched: push });
    pyodide.setStderr({ batched: push });

    const scope = ns(pyodide, opts.namespace);

    try {
      const result = await pyodide.runPythonAsync(source, { globals: scope });
      // Значение последнего выражения показываем, как в REPL.
      if (result !== undefined && result !== null) {
        let repr;
        try { repr = result.toString(); } catch (e) { repr = String(result); }
        if (repr !== 'undefined' && repr !== 'None') push(repr);
        if (result && typeof result.destroy === 'function') result.destroy();
      }
      return { ok: true, out: buf, error: null };
    } catch (e) {
      return { ok: false, out: buf, error: trimTraceback(e.message || String(e)) };
    } finally {
      pyodide.setStdout({});
      pyodide.setStderr({});
      if (!opts.namespace) { try { scope.destroy(); } catch (err) { /* пустяки */ } }
    }
  };

  /**
   * Блок You Do: выполнить код ученика, затем прогнать по нему скрытые
   * ассерты в том же пространстве имён.
   *
   * @returns {{ok, passed, out, error, failure}}
   *   ok      — код ученика выполнился без исключения
   *   passed  — ассерты прошли
   *   failure — текст непройденного ассерта
   */
  P.check = async function (userSource, testSource, opts) {
    opts = opts || {};
    const nsId = opts.namespace || ('check-' + Math.random().toString(36).slice(2));
    P.resetNamespace(nsId);

    const first = await P.run(userSource, {
      packages: opts.packages,
      namespace: nsId,
      onProgress: opts.onProgress
    });

    if (!first.ok) {
      P.resetNamespace(nsId);
      return { ok: false, passed: false, out: first.out, error: first.error, failure: null };
    }

    const harness =
      'def __mlp_check():\n' +
      testSource.split('\n').map(l => '    ' + l).join('\n') +
      '\n\ntry:\n' +
      '    __mlp_check()\n' +
      '    __mlp_verdict = None\n' +
      'except AssertionError as __e:\n' +
      '    __mlp_verdict = str(__e) or "Проверка не пройдена (ассерт без сообщения)"\n' +
      'except Exception as __e:\n' +
      '    __mlp_verdict = type(__e).__name__ + ": " + str(__e)\n' +
      '__mlp_verdict\n';

    const second = await P.run(harness, { namespace: nsId });

    let failure = null;
    try {
      const scope = namespaces[nsId];
      const v = scope.get('__mlp_verdict');
      failure = (v === undefined || v === null) ? null : String(v);
      if (v && typeof v.destroy === 'function') v.destroy();
    } catch (e) {
      failure = second.error || null;
    }

    P.resetNamespace(nsId);

    return {
      ok: true,
      passed: !failure,
      out: first.out,
      error: second.ok ? null : second.error,
      failure
    };
  };

  P.version = PYODIDE_VERSION;

  MLP.python = P;
})(window.MLP);
