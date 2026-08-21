/* ============================================================================
   assignments.js — задания трёх видов, общие для домашней работы
   и контрольной по модулю.

     numeric  — числовой ответ, сверяется с допуском
     code     — Python со скрытыми ассертами, как в блоке You Do
     written  — развёрнутый ответ, самопроверка по эталону и критериям

   Разница между домашним заданием и контрольной — в режиме:

     mode: 'hw'    проверка сразу, решение доступно, оценка накапливается
     mode: 'exam'  ответ фиксируется молча, ничего не раскрывается
                   до нажатия «Сдать работу» — как на настоящей контрольной
   ========================================================================== */

(function (MLP) {
  'use strict';

  const U = MLP.util;

  const KIND_LABEL = {
    numeric: 'числовой ответ',
    code: 'код',
    written: 'развёрнутый ответ',
    local: 'на своей машине'
  };

  /* ==========================================================================
     Числовое задание
     ========================================================================== */

  function numericBody(task, ctx, api) {
    const saved = ctx.saved(task.id);

    const input = U.el('input', {
      type: 'text',
      placeholder: 'ответ',
      value: saved ? saved.value : '',
      autocomplete: 'off',
      spellcheck: 'false'
    });

    const verdict = U.el('span.task__hint');

    function paint() {
      const s = ctx.saved(task.id);
      input.classList.remove('ok', 'fail');
      if (!s) { verdict.textContent = task.hint || ''; verdict.style.color = ''; return; }
      if (!ctx.revealed()) {
        verdict.textContent = 'ответ зафиксирован';
        verdict.style.color = 'var(--fg-muted)';
        return;
      }
      input.classList.add(s.correct ? 'ok' : 'fail');
      verdict.textContent = s.correct ? '✓ верно' : '✗ неверно';
      verdict.style.color = s.correct ? 'var(--green)' : 'var(--red)';
    }

    function submit() {
      const raw = input.value;
      const got = U.parseNumber(raw);
      if (!Number.isFinite(got)) {
        verdict.textContent = 'не понял число';
        verdict.style.color = 'var(--orange)';
        return;
      }
      ctx.onAnswer(task.id, raw, U.near(got, task.answer, task.tolerance));
      paint();
      api.refresh();
    }

    input.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });

    const row = U.el('div.task__answer',
      input,
      task.unit ? U.el('span.faint', { text: task.unit }) : null,
      U.el('button.btn.btn--sm', { onclick: submit },
        ctx.mode === 'exam' ? 'Зафиксировать' : 'Проверить'),
      verdict
    );

    api.onRepaint(paint);
    paint();
    return row;
  }

  /* ==========================================================================
     Задание с кодом
     ========================================================================== */

  function codeBody(task, ctx, api) {
    const savedCode = ctx.savedCode ? ctx.savedCode(task.id) : undefined;
    const starter = savedCode !== undefined ? savedCode : (task.starter || '');

    const ta = U.el('textarea', {
      spellcheck: 'false', autocomplete: 'off',
      rows: Math.max(5, String(starter).split('\n').length + 1)
    });
    ta.value = starter;
    U.tabInTextarea(ta);
    if (ctx.saveCode) {
      ta.addEventListener('input', U.debounce(() => ctx.saveCode(task.id, ta.value), 500));
    }

    const status = U.el('span.faint', { style: { fontSize: '11px' } });
    const packages = task.packages || ['numpy'];

    const editor = U.el('div.editor',
      U.el('div.editor__bar',
        U.el('span', { text: 'python' }),
        U.el('span', { text: '· ' + packages.join(', ') }),
        U.el('span.spacer'),
        status),
      ta
    );

    const out = U.el('div.out', { hidden: true },
      U.el('div.out__bar', { text: 'вывод' }), U.el('pre'));
    const outPre = out.querySelector('pre');

    const verdict = U.el('div.verdict', { hidden: true });

    const btnRun = U.el('button.btn.btn--sm', { text: 'Запустить' });
    const btnSubmit = U.el('button.btn.btn--sm.btn--accent', {
      text: ctx.mode === 'exam' ? 'Зафиксировать ответ' : 'Проверить'
    });

    // Эталонный код. На контрольной закрыт до сдачи работы.
    let btnRef = null;
    if (task.solutionCode) {
      btnRef = U.el('button.btn.btn--sm.btn--ghost', {
        text: 'Показать эталон',
        onclick: () => {
          const b = U.el('div');
          b.appendChild(U.el('p.faint', { text:
            'Совпадать дословно не обязано — проверка смотрит на результат, а не на текст.' }));
          b.appendChild(U.el('div.listing',
            U.el('div.listing__bar', { text: 'эталон' }),
            U.el('pre', U.el('code', { html: U.highlightPython(task.solutionCode) }))));
          U.modal('Эталонное решение', b);
        }
      });
      const gateRef = () => { btnRef.hidden = ctx.mode === 'exam' && !ctx.revealed(); };
      api.onRepaint(gateRef);
      gateRef();
    }

    function showOut(text, isErr) {
      out.hidden = false;
      out.classList.toggle('out--err', !!isErr);
      outPre.textContent = text && text.trim() ? text : '(без вывода)';
    }

    btnRun.addEventListener('click', async () => {
      btnRun.disabled = btnSubmit.disabled = true;
      try {
        const res = await MLP.python.run(ta.value, {
          packages,
          namespace: ctx.nsPrefix + '/' + task.id + '/run',
          onProgress: m => { status.textContent = String(m).slice(0, 50); }
        });
        showOut(res.ok ? res.out : (res.out + '\n' + res.error), !res.ok);
      } catch (e) { showOut(e.message, true); }
      finally { btnRun.disabled = btnSubmit.disabled = false; status.textContent = ''; }
    });

    btnSubmit.addEventListener('click', async () => {
      btnRun.disabled = btnSubmit.disabled = true;
      btnSubmit.textContent = 'Проверяю…';
      try {
        const res = await MLP.python.check(ta.value, task.tests, {
          packages,
          namespace: ctx.nsPrefix + '/' + task.id + '/check',
          onProgress: m => { status.textContent = String(m).slice(0, 50); }
        });
        showOut(res.ok ? res.out : (res.out + '\n' + res.error), !res.ok);
        ctx.onAnswer(task.id, '(код)', res.ok && res.passed, res.failure || null);
        paint(res);
        api.refresh();
      } catch (e) { showOut(e.message, true); }
      finally {
        btnRun.disabled = btnSubmit.disabled = false;
        btnSubmit.textContent = ctx.mode === 'exam' ? 'Зафиксировать ответ' : 'Проверить';
        status.textContent = '';
      }
    });

    function paint(lastRes) {
      const s = ctx.saved(task.id);
      if (!s) { verdict.hidden = true; return; }
      verdict.hidden = false;
      U.clear(verdict);

      if (!ctx.revealed()) {
        verdict.className = 'verdict';
        verdict.style.background = 'var(--bg-inset)';
        verdict.style.border = '1px solid var(--line)';
        verdict.style.color = 'var(--fg-muted)';
        verdict.appendChild(U.el('span.verdict__icon', { text: '•' }));
        verdict.appendChild(U.el('span', { text: 'Ответ зафиксирован. Результат — после сдачи работы.' }));
        return;
      }

      verdict.removeAttribute('style');
      verdict.className = 'verdict verdict--' + (s.correct ? 'ok' : 'fail');
      verdict.appendChild(U.el('span.verdict__icon', { text: s.correct ? '✓' : '✗' }));
      verdict.appendChild(U.el('span', {
        text: s.correct ? 'Задание зачтено.'
                        : (s.note || (lastRes && lastRes.failure) || 'Ответ неверный.')
      }));
    }

    api.onRepaint(() => paint(null));
    paint(null);

    return U.el('div',
      editor,
      U.el('div.row', btnRun, btnSubmit, btnRef),
      out,
      verdict
    );
  }

  /* ==========================================================================
     Развёрнутый ответ (самопроверка)
     ========================================================================== */

  function writtenBody(task, ctx, api) {
    const saved = ctx.saved(task.id);

    const ta = U.el('textarea', {
      spellcheck: 'true', rows: 6,
      placeholder: 'Разверни ответ письменно, как на семинаре: формулировка, обоснование, вывод.'
    });
    ta.value = saved && saved.value && saved.value !== '(код)' ? saved.value : '';
    ta.style.fontFamily = 'var(--font-sans)';
    ta.style.whiteSpace = 'pre-wrap';

    const editor = U.el('div.editor',
      U.el('div.editor__bar', U.el('span', { text: 'твой ответ' })), ta);

    const reveal = U.el('div', { hidden: true });
    const verdict = U.el('div.verdict', { hidden: true });

    const btnCompare = U.el('button.btn.btn--sm', {
      text: ctx.mode === 'exam' ? 'Зафиксировать ответ' : 'Сверить с эталоном'
    });

    function mark(correct) {
      ctx.onAnswer(task.id, ta.value, correct);
      paint();
      api.refresh();
    }

    btnCompare.addEventListener('click', () => {
      if (!ta.value.trim()) {
        U.toast('Сначала напиши ответ', 'warn');
        return;
      }
      if (ctx.mode === 'exam') { mark(null); return; }   // на контрольной оценим после сдачи
      reveal.hidden = false;
      U.typeset(reveal);
    });

    // Эталон и критерии
    U.clear(reveal);
    if (task.criteria && task.criteria.length) {
      reveal.appendChild(U.el('div.callout.callout--note',
        U.el('div.callout__label', { text: 'Что должно быть в ответе' }),
        U.el('ul.prose', task.criteria.map(c => U.el('li', { html: c })))
      ));
    }
    if (task.reference) {
      reveal.appendChild(U.el('div.callout.callout--definition',
        U.el('div.callout__label', { text: 'Эталон' }),
        U.el('div.prose', { html: task.reference })
      ));
    }
    reveal.appendChild(U.el('div.row',
      U.el('span.faint', { style: { fontSize: '12px' }, text: 'Честная самооценка:' }),
      U.el('button.btn.btn--sm', { onclick: () => mark(true) }, 'Совпало по существу'),
      U.el('button.btn.btn--sm.btn--ghost', { onclick: () => mark(false) }, 'Не совпало')
    ));

    function paint() {
      const s = ctx.saved(task.id);
      if (!s || s.correct === null || s.correct === undefined) {
        if (s && ctx.mode === 'exam' && !ctx.revealed()) {
          verdict.hidden = false;
          U.clear(verdict);
          verdict.className = 'verdict';
          verdict.style.background = 'var(--bg-inset)';
          verdict.style.border = '1px solid var(--line)';
          verdict.style.color = 'var(--fg-muted)';
          verdict.appendChild(U.el('span.verdict__icon', { text: '•' }));
          verdict.appendChild(U.el('span', { text: 'Ответ зафиксирован.' }));
        } else {
          verdict.hidden = true;
        }
        return;
      }
      if (ctx.mode === 'exam' && ctx.revealed()) reveal.hidden = false;
      verdict.hidden = false;
      U.clear(verdict);
      verdict.removeAttribute('style');
      verdict.className = 'verdict verdict--' + (s.correct ? 'ok' : 'fail');
      verdict.appendChild(U.el('span.verdict__icon', { text: s.correct ? '✓' : '✗' }));
      verdict.appendChild(U.el('span', {
        text: s.correct ? 'Зачтено по самооценке.' : 'Не зачтено — вернись к теории и переформулируй.'
      }));
    }

    api.onRepaint(paint);
    paint();

    return U.el('div', editor, U.el('div.row', btnCompare), reveal, verdict);
  }

  /* ==========================================================================
     Задание на своей машине
     ========================================================================== */

  /**
   * Есть вещи, которых в браузере не бывает: git, виртуальные окружения,
   * запуск процессов. Делать вид, что мы их проверяем, — враньё. Такое
   * задание выполняется на настоящей машине, а платформа даёт точные шаги,
   * говорит что должно получиться, и принимает честную отметку.
   */
  function localBody(task, ctx, api) {
    const box = U.el('div.localtask');

    if (task.steps && task.steps.length) {
      box.appendChild(U.el('div.localtask__label', { text: 'Что сделать у себя' }));
      box.appendChild(U.el('ol.localtask__steps',
        task.steps.map(s => U.el('li.prose', { html: s }))));
    }

    if (task.expect) {
      box.appendChild(U.el('div.localtask__label', { text: 'Что должно получиться' }));
      box.appendChild(U.el('div.listing',
        U.el('div.listing__bar', { text: task.expectCaption || 'ожидаемый результат' }),
        U.el('pre', { text: task.expect })));
    }

    if (task.criteria && task.criteria.length) {
      box.appendChild(U.el('div.localtask__label', { text: 'Считается сделанным, если' }));
      box.appendChild(U.el('ul.prose', task.criteria.map(c => U.el('li', { html: c }))));
    }

    const verdict = U.el('div.verdict', { hidden: true });

    function mark(done) {
      ctx.onAnswer(task.id, done ? 'сделано' : 'не вышло', done);
      paint();
      api.refresh();
    }

    const buttons = U.el('div.row',
      U.el('span.faint', { style: { fontSize: '12px' }, text: 'Честная отметка:' }),
      U.el('button.btn.btn--sm', { onclick: () => mark(true) }, 'Сделал, результат совпал'),
      U.el('button.btn.btn--sm.btn--ghost', { onclick: () => mark(false) }, 'Не получилось')
    );

    function paint() {
      const s = ctx.saved(task.id);
      if (!s) { verdict.hidden = true; return; }
      if (ctx.mode === 'exam' && !ctx.revealed()) {
        verdict.hidden = false;
        U.clear(verdict);
        verdict.className = 'verdict';
        verdict.style.background = 'var(--bg-inset)';
        verdict.style.border = '1px solid var(--line)';
        verdict.style.color = 'var(--fg-muted)';
        verdict.appendChild(U.el('span.verdict__icon', { text: '•' }));
        verdict.appendChild(U.el('span', { text: 'Отметка принята.' }));
        return;
      }
      verdict.hidden = false;
      U.clear(verdict);
      verdict.removeAttribute('style');
      verdict.className = 'verdict verdict--' + (s.correct ? 'ok' : 'fail');
      verdict.appendChild(U.el('span.verdict__icon', { text: s.correct ? '✓' : '✗' }));
      verdict.appendChild(U.el('span', {
        text: s.correct
          ? 'Отмечено как выполненное. Проверить это платформа не может — доверие на тебе.'
          : 'Отмечено как невыполненное. Вернись к шагам и разберись, где разошлось.'
      }));
    }

    api.onRepaint(paint);
    paint();

    return U.el('div', box, buttons, verdict);
  }

  /* ==========================================================================
     Общая сборка
     ========================================================================== */

  const BUILDERS = {
    numeric: numericBody,
    code: codeBody,
    written: writtenBody,
    local: localBody
  };

  /**
   * Отрисовать список заданий.
   *
   * @param {HTMLElement} host
   * @param {Array} tasks
   * @param {object} ctx
   *   mode        'hw' | 'exam'
   *   nsPrefix    префикс пространства имён Pyodide
   *   saved(id)   -> {value, correct} | null
   *   onAnswer(id, value, correct, note)
   *   revealed()  -> boolean, показывать ли правильность
   *   savedCode(id) / saveCode(id, src)   необязательные, для заданий с кодом
   *   onScore(score, total)               вызывается при изменении оценки
   */
  function render(host, tasks, ctx) {
    if (!tasks || !tasks.length) return null;

    const repaints = [];
    const api = {
      onRepaint: fn => repaints.push(fn),
      repaintAll: () => repaints.forEach(f => { try { f(); } catch (e) { console.error(e); } }),
      refresh: () => { if (ctx.onScore) ctx.onScore(scoreOf(tasks, ctx)); }
    };

    const box = U.el('div');

    tasks.forEach((t, i) => {
      const kind = t.kind || 'numeric';
      const build = BUILDERS[kind];

      const node = U.el('div.task.task--assign',
        U.el('div.task__head',
          U.el('div.task__num', { text: '№' + (i + 1) }),
          U.el('div.task__stmt.prose', { html: t.statement })
        ),
        U.el('div.task__kind',
          U.el('span.tag.tag--planned', { text: KIND_LABEL[kind] || kind }),
          U.el('span.faint', { text: (t.points || 1) + ' ' + U.plural(t.points || 1, 'балл', 'балла', 'баллов') })
        )
      );

      const body = U.el('div.task__body');
      if (!build) {
        body.appendChild(U.el('div.prose.faint', { text: 'Неизвестный вид задания: ' + kind }));
      } else {
        body.appendChild(build(t, ctx, api));
      }
      node.appendChild(body);

      if (Array.isArray(t.solution) && t.solution.length) {
        const sol = U.el('details.solution',
          U.el('summary', { text: 'Показать решение' }),
          U.el('div.solution__body', t.solution.map((step, k) =>
            U.el('div.solution__step',
              U.el('div.solution__i', { text: String(k + 1) }),
              U.el('div.solution__t.prose', { html: step })
            )))
        );
        // На контрольной решение закрыто до сдачи работы.
        const gate = () => {
          const open = ctx.mode !== 'exam' || ctx.revealed();
          sol.hidden = !open;
        };
        api.onRepaint(gate);
        gate();
        node.appendChild(sol);
      }

      box.appendChild(node);
    });

    host.appendChild(box);
    U.typeset(box);

    return { node: box, repaint: api.repaintAll };
  }

  /** Баллы: сумма points по верно выполненным заданиям. */
  function scoreOf(tasks, ctx) {
    let score = 0, total = 0;
    tasks.forEach(t => {
      const p = t.points || 1;
      total += p;
      const s = ctx.saved(t.id);
      if (s && s.correct) score += p;
    });
    return { score, total };
  }

  MLP.assignments = { render, scoreOf, KIND_LABEL };
})(window.MLP);
