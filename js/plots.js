/* ============================================================================
   plots.js — интерактивные графики на Plotly.

   Два режима, оба описываются прямо в JSON урока:

   1) kind: "spec"     — сырая спецификация Plotly (data + layout).
                         Статичная картинка, ничего программировать не надо.

   2) kind: "builder"  — именованный построитель из этого файла плюс
                         ползунки. Построитель получает значения ползунков
                         и возвращает {data, layout, readout}.

   Новый вид интерактивной визуализации = новый register() здесь.
   Так JSON остаётся данными: платформа не исполняет код из пакетов.
   ========================================================================== */

(function (MLP) {
  'use strict';

  const builders = {};

  const C = {
    blue:   '#4fc1ff',
    orange: '#ffab5e',
    green:  '#7fd68a',
    violet: '#c792ea',
    red:    '#ff6b6b',
    grid:   '#2f2f35',
    zero:   '#4a4a52',
    text:   '#8f8f99'
  };

  /** Общий тёмный каркас — чтобы все графики выглядели одинаково. */
  function base(extra) {
    return Object.assign({
      paper_bgcolor: 'rgba(0,0,0,0)',
      plot_bgcolor: 'rgba(0,0,0,0)',
      font: { family: "'JetBrains Mono', monospace", size: 11, color: C.text },
      margin: { l: 48, r: 22, t: 28, b: 44 },
      showlegend: true,
      legend: { bgcolor: 'rgba(0,0,0,0)', font: { size: 11 }, orientation: 'h', y: -0.16 },
      hovermode: 'closest'
    }, extra || {});
  }

  function axis(title, range) {
    return {
      title: title ? { text: title, font: { size: 11 } } : undefined,
      gridcolor: C.grid,
      zerolinecolor: C.zero,
      zerolinewidth: 1.5,
      range: range,
      color: C.text
    };
  }

  /** Стрелка от (0,0) к (x,y): линия + наконечник треугольником. */
  function arrow(x, y, color, name, dash) {
    const len = Math.hypot(x, y);
    const traces = [{
      x: [0, x], y: [0, y],
      mode: 'lines',
      line: { color, width: 3, dash: dash || 'solid' },
      name: name,
      hovertemplate: name + ': (%{x:.2f}, %{y:.2f})<extra></extra>'
    }];
    if (len > 1e-9) {
      const ux = x / len, uy = y / len;
      const h = Math.min(0.36, len * 0.28);       // длина наконечника
      const w = h * 0.5;                           // полуширина
      const bx = x - ux * h, by = y - uy * h;
      traces.push({
        x: [x, bx - uy * w, bx + uy * w, x],
        y: [y, by + ux * w, by - ux * w, y],
        mode: 'lines', fill: 'toself',
        fillcolor: color, line: { color, width: 0 },
        hoverinfo: 'skip', showlegend: false
      });
    }
    return traces;
  }

  /* ==========================================================================
     Построители
     ========================================================================== */

  /**
   * vectors2d — два вектора на плоскости, их сумма и проекция.
   * Ползунки: ax, ay, bx, by.
   */
  builders.vectors2d = function (p) {
    const ax = p.ax, ay = p.ay, bx = p.bx, by = p.by;
    const sx = ax + bx, sy = ay + by;

    const na = Math.hypot(ax, ay);
    const nb = Math.hypot(bx, by);
    const dot = ax * bx + ay * by;
    const cos = (na > 1e-9 && nb > 1e-9) ? dot / (na * nb) : NaN;
    const ang = Number.isFinite(cos) ? Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI : NaN;

    const data = []
      .concat(arrow(ax, ay, C.blue, 'a'))
      .concat(arrow(bx, by, C.orange, 'b'))
      .concat(arrow(sx, sy, C.green, 'a + b'))
      .concat([{
        x: [ax, sx, bx], y: [ay, sy, by],
        mode: 'lines',
        line: { color: '#3d3d45', width: 1, dash: 'dot' },
        hoverinfo: 'skip', showlegend: false, name: 'параллелограмм'
      }]);

    const lim = Math.max(5, Math.abs(sx), Math.abs(sy), na, nb) * 1.25;

    const F = MLP.util.fmt;
    const readout =
      '|a| = <b>' + F(na, 3) + '</b>   |b| = <b>' + F(nb, 3) + '</b>   ' +
      'a·b = <b>' + F(dot, 3) + '</b>   ' +
      'угол = <b>' + (Number.isFinite(ang) ? F(ang, 1) + '°' : '—') + '</b>   ' +
      'a+b = <b>(' + F(sx, 2) + ', ' + F(sy, 2) + ')</b>';

    return {
      data,
      layout: base({
        xaxis: Object.assign(axis('x', [-lim, lim]), { scaleanchor: 'y', scaleratio: 1 }),
        yaxis: axis('y', [-lim, lim])
      }),
      readout
    };
  };

  /**
   * curve2d — семейство y = f(x) с параметрами.
   * Ожидает p.fn — имя формулы из набора ниже.
   */
  builders.curve2d = function (p, cfg) {
    const kind = (cfg && cfg.fn) || 'line';
    const xs = [];
    const n = 240;
    const x0 = (cfg && cfg.xmin !== undefined) ? cfg.xmin : -5;
    const x1 = (cfg && cfg.xmax !== undefined) ? cfg.xmax : 5;
    for (let i = 0; i <= n; i++) xs.push(x0 + (x1 - x0) * i / n);

    let f, label;
    if (kind === 'quadratic') {
      f = x => p.a * x * x + p.b * x + p.c;
      label = 'y = ax² + bx + c';
    } else if (kind === 'exp') {
      f = x => p.a * Math.exp(p.k * x);
      label = 'y = a·e^{kx}';
    } else {
      f = x => p.k * x + p.b;
      label = 'y = kx + b';
    }

    const ys = xs.map(f);
    return {
      data: [{
        x: xs, y: ys, mode: 'lines',
        line: { color: C.blue, width: 2.5 },
        name: label
      }],
      layout: base({ xaxis: axis('x'), yaxis: axis('y') }),
      readout: label
    };
  };

  /**
   * surface3d — поверхность z = f(x, y) для разговора про градиент.
   * cfg.fn: 'paraboloid' | 'saddle'
   */
  builders.surface3d = function (p, cfg) {
    const kind = (cfg && cfg.fn) || 'paraboloid';
    const n = 44, lim = 3;
    const xs = [], ys = [];
    for (let i = 0; i < n; i++) {
      const t = -lim + 2 * lim * i / (n - 1);
      xs.push(t); ys.push(t);
    }
    const a = p.a !== undefined ? p.a : 1;
    const b = p.b !== undefined ? p.b : 1;
    const f = kind === 'saddle'
      ? (x, y) => a * x * x - b * y * y
      : (x, y) => a * x * x + b * y * y;

    const z = ys.map(y => xs.map(x => f(x, y)));

    return {
      data: [{
        type: 'surface', x: xs, y: ys, z,
        colorscale: [[0, '#1b3a52'], [0.5, '#2a7ca8'], [1, '#4fc1ff']],
        showscale: false,
        contours: { z: { show: true, usecolormap: true, project: { z: true } } },
        name: 'z = f(x, y)'
      }],
      layout: base({
        margin: { l: 0, r: 0, t: 10, b: 0 },
        showlegend: false,
        scene: {
          xaxis: Object.assign(axis('x'), { backgroundcolor: 'rgba(0,0,0,0)', showbackground: true }),
          yaxis: Object.assign(axis('y'), { backgroundcolor: 'rgba(0,0,0,0)', showbackground: true }),
          zaxis: Object.assign(axis('z'), { backgroundcolor: 'rgba(0,0,0,0)', showbackground: true }),
          camera: { eye: { x: 1.5, y: 1.5, z: 1.1 } }
        }
      }),
      readout: (kind === 'saddle' ? 'z = a·x² − b·y²' : 'z = a·x² + b·y²') +
               '   a = <b>' + MLP.util.fmt(a, 2) + '</b>   b = <b>' + MLP.util.fmt(b, 2) + '</b>'
    };
  };

  /* ==========================================================================
     Публичный интерфейс
     ========================================================================== */

  const Plots = {

    register(name, fn) { builders[name] = fn; },
    has(name) { return typeof builders[name] === 'function'; },
    list() { return Object.keys(builders); },

    ready() {
      if (window.Plotly) return Promise.resolve(true);
      return new Promise(res => {
        let n = 0;
        const t = setInterval(() => {
          if (window.Plotly) { clearInterval(t); res(true); }
          else if (++n > 100) { clearInterval(t); res(false); }
        }, 100);
      });
    },

    /**
     * Отрисовать визуализацию урока в контейнер.
     * @param {HTMLElement} host  куда рисовать (внутри создаст .viz)
     * @param {object} visual     описание из JSON урока
     */
    async render(host, visual) {
      const U = MLP.util;
      const wrap = U.el('div.viz');
      const plotEl = U.el('div.viz__plot');
      wrap.appendChild(plotEl);
      host.appendChild(wrap);

      const okPlotly = await Plots.ready();
      if (!okPlotly) {
        plotEl.style.height = 'auto';
        plotEl.appendChild(U.el('div', { style: { padding: '30px', color: '#8f8f99', fontSize: '13px' } },
          'Plotly не загрузился (нужен интернет — библиотека тянется с CDN). ' +
          'Остальная часть урока работает.'));
        return;
      }

      const kind = visual.kind || 'builder';

      if (kind === 'spec') {
        await window.Plotly.newPlot(plotEl, visual.data, Object.assign(base(), visual.layout || {}),
          { displayModeBar: false, responsive: true });
        if (visual.readout) {
          wrap.appendChild(U.el('div.viz__readout', { html: visual.readout }));
        }
        return;
      }

      const build = builders[visual.builder];
      if (!build) {
        plotEl.appendChild(U.el('div', { style: { padding: '30px', color: '#ff6b6b', fontSize: '13px' } },
          'Построитель "' + visual.builder + '" не зарегистрирован.'));
        return;
      }

      const controls = visual.controls || [];
      const params = {};
      controls.forEach(c => { params[c.id] = c.value; });

      const readoutEl = U.el('div.viz__readout');

      function draw(firstTime) {
        const out = build(params, visual.config || {});
        const layout = out.layout || base();
        if (firstTime) {
          window.Plotly.newPlot(plotEl, out.data, layout,
            { displayModeBar: false, responsive: true });
        } else {
          window.Plotly.react(plotEl, out.data, layout,
            { displayModeBar: false, responsive: true });
        }
        readoutEl.innerHTML = out.readout || '';
      }

      if (controls.length) {
        const box = U.el('div.viz__controls');
        controls.forEach(c => {
          const val = U.el('span.ctrl__val', { text: String(c.value) });
          const input = U.el('input', {
            type: 'range',
            min: c.min, max: c.max,
            step: c.step !== undefined ? c.step : 0.1,
            value: c.value,
            oninput: e => {
              params[c.id] = parseFloat(e.target.value);
              val.textContent = e.target.value;
              draw(false);
            }
          });
          box.appendChild(U.el('div.ctrl',
            U.el('div.ctrl__label', U.el('span', { text: c.label || c.id }), val),
            input
          ));
        });
        wrap.appendChild(box);
      }

      wrap.appendChild(readoutEl);
      draw(true);
    }
  };

  MLP.plots = Plots;
})(window.MLP);
