/* ============================================================================
   quiz.js — контрольный тест урока.

   Порог сдачи берётся из настроек (по умолчанию 4 из 5). Пересдач сколько
   угодно, засчитывается лучший результат. После проверки показывается разбор
   каждого вопроса со ссылкой на нужное место теории — ошибка без разбора
   ничему не учит.
   ========================================================================== */

(function (MLP) {
  'use strict';

  const U = MLP.util;

  /**
   * @param {HTMLElement} host
   * @param {Array} questions
   * @param {object} ctx {moduleId, lessonId, record, onChange}
   */
  function render(host, questions, ctx) {
    if (!questions || !questions.length) return null;

    const threshold = Math.min(MLP.state.settings().quizThreshold, questions.length);
    const picked = new Array(questions.length).fill(-1);
    let locked = false;

    const box = U.el('div.quiz');
    const qNodes = [];

    questions.forEach((q, qi) => {
      const optNodes = [];
      const explain = U.el('div.quiz__explain', { hidden: true },
        U.el('span', { html: '<b>Разбор.</b> ' + (q.explain || 'Пояснение не записано.') }),
        q.ref ? U.el('span.quiz__ref', { text: q.ref }) : null
      );

      const qNode = U.el('div.quiz__q',
        U.el('div.quiz__stmt',
          U.el('span.quiz__n', { text: (qi + 1) + '.' }),
          U.el('span.prose', { html: q.q })
        ),
        q.options.map((text, oi) => {
          const radio = U.el('input', { type: 'radio', name: 'q' + ctx.lessonId + '_' + qi });
          const label = U.el('label.opt', radio, U.el('span.prose', { html: text }));
          label.addEventListener('click', e => {
            if (locked) { e.preventDefault(); return; }
            picked[qi] = oi;
            optNodes.forEach(n => n.classList.remove('opt--picked'));
            label.classList.add('opt--picked');
            radio.checked = true;
            updateFoot();
          });
          optNodes.push(label);
          return label;
        }),
        explain
      );

      qNodes.push({ node: qNode, opts: optNodes, explain });
      box.appendChild(qNode);
    });

    const scoreEl = U.el('div.quiz__score', { text: '0 / ' + questions.length + ' отвечено' });
    const btnCheck = U.el('button.btn.btn--primary', { disabled: true }, 'Проверить');
    const btnRetry = U.el('button.btn', { hidden: true }, 'Пройти заново');
    const foot = U.el('div.quiz__foot', scoreEl, btnRetry, btnCheck);
    box.appendChild(foot);

    function updateFoot() {
      const answered = picked.filter(v => v >= 0).length;
      scoreEl.textContent = answered + ' / ' + questions.length + ' отвечено';
      scoreEl.className = 'quiz__score';
      btnCheck.disabled = answered < questions.length;
    }

    function grade() {
      locked = true;
      let score = 0;

      qNodes.forEach((qn, qi) => {
        const right = questions[qi].correct;
        qn.opts.forEach((n, oi) => {
          n.classList.add('opt--locked');
          n.classList.remove('opt--picked');
          if (oi === right) n.classList.add('opt--right');
          else if (oi === picked[qi]) n.classList.add('opt--wrong');
        });
        if (picked[qi] === right) score++;
        else qn.explain.hidden = false;
      });

      const passed = score >= threshold;
      scoreEl.textContent = score + ' из ' + questions.length +
        ' — ' + (passed ? 'зачёт' : 'нужно минимум ' + threshold);
      scoreEl.className = 'quiz__score quiz__score--' + (passed ? 'ok' : 'fail');

      btnCheck.hidden = true;
      btnRetry.hidden = false;

      MLP.state.setQuiz(ctx.moduleId, ctx.lessonId, score, questions.length, picked.slice());
      MLP.state.refreshCompletion(ctx.moduleId, ctx.lessonId);
      if (ctx.onChange) ctx.onChange();

      U.typeset(box);
      if (passed) U.toast('Тест сдан: ' + score + ' из ' + questions.length, 'ok');
    }

    function reset() {
      locked = false;
      picked.fill(-1);
      qNodes.forEach(qn => {
        qn.explain.hidden = true;
        qn.opts.forEach(n => {
          n.className = 'opt';
          const r = n.querySelector('input');
          if (r) r.checked = false;
        });
      });
      btnCheck.hidden = false;
      btnRetry.hidden = true;
      updateFoot();
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    btnCheck.addEventListener('click', grade);
    btnRetry.addEventListener('click', reset);

    // Прошлый результат показываем как справку, но отвечать надо заново:
    // тест — это проверка, а не музей ответов.
    const prev = ctx.record.quiz;
    if (prev && prev.attempts > 0) {
      foot.insertBefore(
        U.el('span.faint', {
          text: 'лучший результат: ' + prev.best + '/' + (prev.total || questions.length) +
                ' · попыток: ' + prev.attempts,
          style: { fontFamily: 'var(--font-mono)', fontSize: '11px' }
        }),
        btnRetry
      );
    }

    host.appendChild(box);
    updateFoot();
    U.typeset(box);
    return box;
  }

  MLP.quiz = { render };
})(window.MLP);
