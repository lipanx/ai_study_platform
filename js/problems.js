/* ============================================================================
   problems.js — задачи «посчитай руками» с проверкой числового ответа.

   Ответ разбирается терпимо: «1,5», «3/4», «sqrt(2)», «2*sqrt(2)», «pi».
   Сравнение — с допуском (по умолчанию 1e-6, относительный + абсолютный).
   Пошаговое решение всегда рядом, но по умолчанию свёрнуто.
   ========================================================================== */

(function (MLP) {
  'use strict';

  const U = MLP.util;

  function renderProblem(p, i, ctx) {
    const saved = ctx.record.problems[p.id];

    const input = U.el('input', {
      type: 'text',
      placeholder: 'ответ',
      value: saved ? saved.value : '',
      autocomplete: 'off',
      spellcheck: 'false'
    });
    if (saved) input.classList.add(saved.correct ? 'ok' : 'fail');

    const verdict = U.el('span.task__hint');
    if (saved) {
      verdict.textContent = saved.correct ? '✓ верно' : '✗ не сходится';
      verdict.style.color = saved.correct ? 'var(--green)' : 'var(--red)';
    } else if (p.hint) {
      verdict.textContent = p.hint;
    }

    const solution = U.el('details.solution',
      U.el('summary', { text: 'Показать решение' }),
      U.el('div.solution__body',
        (p.solution || []).map((step, k) =>
          U.el('div.solution__step',
            U.el('div.solution__i', { text: String(k + 1) }),
            U.el('div.solution__t.prose', { html: step })
          )
        ),
        (!p.solution || !p.solution.length)
          ? U.el('div.faint', { text: 'Решение для этой задачи не записано.' })
          : null
      )
    );

    function check() {
      const raw = input.value;
      const got = U.parseNumber(raw);

      if (!Number.isFinite(got)) {
        input.classList.remove('ok'); input.classList.add('fail');
        verdict.textContent = 'не понял число';
        verdict.style.color = 'var(--orange)';
        return;
      }

      const correct = U.near(got, p.answer, p.tolerance);
      input.classList.toggle('ok', correct);
      input.classList.toggle('fail', !correct);
      verdict.textContent = correct ? '✓ верно' : '✗ не сходится';
      verdict.style.color = correct ? 'var(--green)' : 'var(--red)';

      MLP.state.setProblem(ctx.moduleId, ctx.lessonId, p.id, raw, correct);
      if (ctx.onChange) ctx.onChange();

      if (!correct) solution.open = true;
    }

    input.addEventListener('keydown', e => { if (e.key === 'Enter') check(); });

    const node = U.el('div.task',
      U.el('div.task__head',
        U.el('div.task__num', { text: '№' + (i + 1) }),
        U.el('div.task__stmt.prose', { html: p.statement })
      ),
      U.el('div.task__answer',
        input,
        p.unit ? U.el('span.faint', { text: p.unit }) : null,
        U.el('button.btn.btn--sm', { onclick: check }, 'Проверить'),
        verdict
      ),
      solution
    );

    return node;
  }

  /**
   * @param {HTMLElement} host
   * @param {Array} problems
   * @param {object} ctx {moduleId, lessonId, record, onChange}
   */
  function render(host, problems, ctx) {
    if (!problems || !problems.length) return null;

    const box = U.el('div');
    problems.forEach((p, i) => box.appendChild(renderProblem(p, i, ctx)));
    host.appendChild(box);
    U.typeset(box);
    return box;
  }

  /** Сколько задач решено верно. */
  function score(problems, record) {
    if (!problems || !problems.length) return { done: 0, total: 0 };
    let done = 0;
    problems.forEach(p => {
      const s = record.problems[p.id];
      if (s && s.correct) done++;
    });
    return { done, total: problems.length };
  }

  MLP.problems = { render, score };
})(window.MLP);
