/* ============================================================================
   record.js — зачётка: успеваемость по модулям.

   Итоговая оценка собирается как в вузе, из трёх составляющих:
     40 % — тесты уроков (средний процент)
     30 % — домашние задания (доля набранных баллов)
     30 % — контрольная работа по модулю

   Оценка выставляется только когда все уроки модуля пройдены и контрольная
   сдана. Пока нет — строка честно показывает «в процессе».
   ========================================================================== */

(function (MLP) {
  'use strict';

  const U = MLP.util;
  const S = () => MLP.state;

  const W_QUIZ = 0.4, W_HW = 0.3, W_EXAM = 0.3;

  function grade(ratio) {
    if (ratio >= 0.9) return { n: 5, label: 'отлично',            cls: 'g5' };
    if (ratio >= 0.75) return { n: 4, label: 'хорошо',            cls: 'g4' };
    if (ratio >= 0.6) return { n: 3, label: 'удовлетворительно',  cls: 'g3' };
    return { n: 2, label: 'неудовлетворительно', cls: 'g2' };
  }

  function pct(x) { return x === null || x === undefined ? '—' : Math.round(x * 100) + '%'; }

  function hhmm(seconds) {
    const h = Math.floor(seconds / 3600);
    const m = Math.round((seconds % 3600) / 60);
    if (!h && !m) return '—';
    return (h ? h + ' ч ' : '') + m + ' мин';
  }

  /** Сводка по одному модулю. */
  function moduleRow(entry) {
    const R = MLP.registry;
    const loaded = R.isLoaded(entry.id);
    const ids = loaded ? R.lessonIds(entry.id) : [];
    const st = S().moduleStats(entry.id, ids);
    const exam = S().peekExam(entry.id);

    const quizRatio = st.quizAvg;
    const hwRatio = st.hwTotal ? st.hwDone / st.hwTotal : null;
    const examRatio = exam && exam.total ? exam.best / exam.total : null;

    // Итог считаем только по тем составляющим, которые вообще есть в модуле.
    let weight = 0, sum = 0;
    if (quizRatio !== null) { sum += quizRatio * W_QUIZ; weight += W_QUIZ; }
    if (hwRatio !== null)   { sum += hwRatio  * W_HW;   weight += W_HW; }
    if (examRatio !== null) { sum += examRatio * W_EXAM; weight += W_EXAM; }
    const finalRatio = weight ? sum / weight : null;

    const complete = loaded && st.total > 0 && st.done === st.total && (!exam || exam.passed);

    return {
      entry, loaded, st, exam,
      quizRatio, hwRatio, examRatio, finalRatio, complete,
      touched: st.started > 0 || (exam && exam.attempts > 0)
    };
  }

  function renderPage(host) {
    const page = U.el('div.page');
    host.appendChild(page);

    page.appendChild(U.el('div.hero',
      U.el('h1', { text: 'Зачётка' }),
      U.el('p', { text:
        'Успеваемость по модулям. Итоговая оценка складывается из тестов (40 %), ' +
        'домашних заданий (30 %) и контрольной работы по модулю (30 %) и выставляется, ' +
        'когда все уроки модуля пройдены, а контрольная сдана.' })
    ));

    const rows = MLP.registry.catalog.map(moduleRow);
    const active = rows.filter(r => r.touched);

    /* ---- общая сводка ---- */

    let lessonsDone = 0, lessonsTotal = 0, timeTotal = 0, examsPassed = 0;
    let qSum = 0, qN = 0;
    rows.forEach(r => {
      lessonsDone += r.st.done;
      lessonsTotal += r.st.total;
      timeTotal += r.st.time;
      if (r.exam && r.exam.passed) examsPassed++;
      if (r.quizRatio !== null) { qSum += r.quizRatio; qN++; }
    });

    page.appendChild(U.el('div.stats',
      U.el('div.stat', U.el('div.stat__n', { text: String(active.length) }),
        U.el('div.stat__l', { text: 'модулей начато' })),
      U.el('div.stat', U.el('div.stat__n', { text: lessonsDone + (lessonsTotal ? '/' + lessonsTotal : '') }),
        U.el('div.stat__l', { text: 'уроков пройдено' })),
      U.el('div.stat', U.el('div.stat__n', { text: qN ? Math.round(100 * qSum / qN) + '%' : '—' }),
        U.el('div.stat__l', { text: 'средний балл тестов' })),
      U.el('div.stat', U.el('div.stat__n', { text: hhmm(timeTotal) }),
        U.el('div.stat__l', { text: 'всего за партой' }))
    ));

    /* ---- таблица ---- */

    if (!active.length) {
      page.appendChild(U.el('div.callout.callout--note',
        U.el('div.callout__label', { text: 'Пусто' }),
        U.el('div.prose', { text:
          'Ни один модуль пока не начат. Открой урок — и строка появится здесь сама.' })
      ));
      return page;
    }

    const table = U.el('table.record');
    table.appendChild(U.el('thead',
      U.el('tr',
        U.el('th', { text: 'Модуль' }),
        U.el('th.num', { text: 'Уроки' }),
        U.el('th.num', { text: 'Тесты' }),
        U.el('th.num', { text: 'ДЗ' }),
        U.el('th.num', { text: 'Контрольная' }),
        U.el('th.num', { text: 'Время' }),
        U.el('th.num', { text: 'Итог' })
      )
    ));

    const tbody = U.el('tbody');

    MLP.registry.branches.forEach(b => {
      const inBranch = active.filter(r => r.entry.branch === b.id);
      if (!inBranch.length) return;

      tbody.appendChild(U.el('tr.record__branch',
        U.el('td', { colspan: 7 },
          U.el('span.branch__mark', { style: { background: b.color, display: 'inline-block', marginRight: '8px' } }),
          U.el('span', { text: b.title })
        )
      ));

      inBranch.forEach(r => {
        const g = r.complete && r.finalRatio !== null ? grade(r.finalRatio) : null;

        const examCell = r.exam && r.exam.attempts
          ? U.el('span', {
              text: r.exam.best + '/' + r.exam.total + (r.exam.passed ? ' ✓' : ''),
              style: { color: r.exam.passed ? 'var(--green)' : 'var(--orange)' }
            })
          : U.el('span.faint', { text: '—' });

        tbody.appendChild(U.el('tr',
          U.el('td',
            U.el('a', {
              href: '#/' + encodeURIComponent(r.entry.id),
              onclick: e => { e.preventDefault(); MLP.app.openModule(r.entry.id); }
            }, r.entry.title),
            U.el('span.record__track', { text: r.entry.track === 'full' ? 'полный' : 'база' })
          ),
          U.el('td.num', { text: r.st.done + ' / ' + (r.st.total || '?') }),
          U.el('td.num', { text: pct(r.quizRatio) }),
          U.el('td.num', { text: r.st.hwTotal ? r.st.hwDone + '/' + r.st.hwTotal : '—' }),
          U.el('td.num', examCell),
          U.el('td.num', { text: hhmm(r.st.time) }),
          U.el('td.num',
            g ? U.el('span.grade.grade--' + g.cls, { title: g.label, text: String(g.n) })
              : U.el('span.faint', { text: r.finalRatio !== null ? pct(r.finalRatio) : '—' }))
        ));
      });
    });

    table.appendChild(tbody);
    page.appendChild(table);

    page.appendChild(U.el('div.callout.callout--note',
      U.el('div.callout__label', { text: 'Как читать' }),
      U.el('div.prose', { html:
        'Цифра в колонке «Итог» — оценка по пятибалльной шкале: ' +
        '<b>5</b> от 90 %, <b>4</b> от 75 %, <b>3</b> от 60 %. ' +
        'Пока модуль не закончен, вместо оценки стоит текущий процент — ' +
        'это не оценка, а промежуточный срез.' })
    ));

    return page;
  }

  MLP.record = { renderPage, grade, moduleRow };
})(window.MLP);
