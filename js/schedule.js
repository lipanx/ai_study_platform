/* ============================================================================
   schedule.js — расписание, дневная норма, серия занятий, учебный план.

   Идея простая и честная: платформа не заставляет заниматься в конкретный час,
   но ведёт учёт как учебное заведение. Ты объявляешь учебные дни недели и норму
   на день; платформа считает, выполнена ли норма, сколько дней подряд ты её
   держишь, отстаёшь ли от собственного плана и когда при таком темпе закончится
   очередь модулей.
   ========================================================================== */

(function (MLP) {
  'use strict';

  const U = MLP.util;
  const S = () => MLP.state;

  const WD_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  const WD_FULL  = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
  // Заголовки столбцов теплокарты — именительный падеж.
  const MONTHS   = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  // Даты вида «6 мая 2028» — родительный. Отличается только май.
  const MONTHS_GEN = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

  const Sch = {};

  /* ==========================================================================
     Расчёты
     ========================================================================== */

  Sch.cfg = () => S().schedule();

  Sch.isStudyDay = function (dateStr) {
    const d = S().parseYmd(dateStr);
    if (!d) return false;
    return Sch.cfg().weekdays.indexOf(d.getDay()) !== -1;
  };

  /** Что произошло в конкретный день и выполнена ли норма. */
  Sch.dayStatus = function (dateStr) {
    const cfg = Sch.cfg();
    const rec = S().peekDay(dateStr);
    const minutes = rec ? Math.round(rec.seconds / 60) : 0;
    const lessons = rec ? rec.lessons.length : 0;
    const activity = rec ? (rec.problems + rec.hwTasks + rec.quizzes + rec.exams) : 0;
    const planned = Sch.isStudyDay(dateStr);
    const met = lessons >= cfg.lessonsPerDay || minutes >= cfg.minutesPerDay;
    return { date: dateStr, planned, minutes, lessons, activity, met, touched: minutes > 0 || lessons > 0 || activity > 0 };
  };

  /**
   * Серия: сколько учебных дней подряд норма выполнена.
   * Незанятые дни недели серию не рвут — они просто не учитываются.
   * Сегодняшний день, если норма ещё не сделана, тоже не рвёт: день не кончился.
   */
  Sch.streak = function () {
    const today = S().today();
    let cur = today;
    let n = 0;
    let guard = 0;

    if (Sch.isStudyDay(today) && !Sch.dayStatus(today).met) cur = S().shiftDays(today, -1);

    while (guard++ < 400) {
      if (Sch.isStudyDay(cur)) {
        if (Sch.dayStatus(cur).met) n++;
        else break;
      }
      cur = S().shiftDays(cur, -1);
    }
    return n;
  };

  /** Сводка за последние N дней. */
  Sch.window = function (days) {
    const to = S().today();
    const from = S().shiftDays(to, -(days - 1));
    let minutes = 0, lessons = 0, problems = 0, hw = 0, quizzes = 0, exams = 0, active = 0;
    S().dayRange(from, to).forEach(({ date, rec }) => {
      if (!rec) return;
      minutes += Math.round(rec.seconds / 60);
      lessons += rec.lessons.length;
      problems += rec.problems;
      hw += rec.hwTasks;
      quizzes += rec.quizzes;
      exams += rec.exams;
      if (rec.seconds > 0 || rec.lessons.length) active++;
      void date;
    });
    return { days, minutes, lessons, problems, hw, quizzes, exams, activeDays: active };
  };

  /** Плановый и фактический темп, уроков в неделю. */
  Sch.pace = function () {
    const cfg = Sch.cfg();
    const planned = cfg.weekdays.length * cfg.lessonsPerDay;
    const last28 = Sch.window(28);
    const actual = last28.lessons / 4;
    return { planned, actual, hasData: last28.activeDays > 0 };
  };

  /** Отставание или опережение относительно собственного плана, в уроках. */
  Sch.balance = function () {
    const cfg = Sch.cfg();
    if (!cfg.startDate) return null;
    const today = S().today();
    const span = S().daysBetween(cfg.startDate, today);
    if (span < 0) return null;

    let studyDays = 0;
    for (let i = 0; i <= span; i++) {
      if (Sch.isStudyDay(S().shiftDays(cfg.startDate, i))) studyDays++;
    }
    const expected = studyDays * cfg.lessonsPerDay;

    let done = 0;
    Object.keys(S().daily()).forEach(d => {
      if (d >= cfg.startDate && d <= today) done += S().daily()[d].lessons.length;
    });

    return { expected, done, delta: done - expected, studyDays };
  };

  /** Сколько уроков в модуле: по факту, если загружен, иначе оценка из реестра. */
  Sch.moduleSize = function (moduleId) {
    const R = MLP.registry;
    if (R.isLoaded(moduleId)) {
      const ids = R.lessonIds(moduleId);
      if (ids.length) return { total: ids.length, done: S().moduleStats(moduleId, ids).done, exact: true };
    }
    const entry = R.entry(moduleId);
    return { total: (entry && entry.estLessons) || 8, done: 0, exact: false };
  };

  /** Прогноз сроков по очереди модулей. */
  Sch.forecast = function () {
    const cfg = Sch.cfg();
    const pace = Sch.pace();
    const perWeek = pace.hasData && pace.actual > 0.2 ? pace.actual : pace.planned;
    const perDay = perWeek / 7;

    let cursor = 0;                    // накопленные календарные дни
    const rows = cfg.queue.map(id => {
      const entry = MLP.registry.entry(id);
      const size = Sch.moduleSize(id);
      const left = Math.max(0, size.total - size.done);
      const days = perDay > 0 ? Math.ceil(left / perDay) : null;
      cursor += days || 0;
      return {
        id,
        title: entry ? entry.title : id,
        branch: entry ? entry.branch : '?',
        status: entry ? entry.status : 'planned',
        total: size.total,
        done: size.done,
        exact: size.exact,
        finish: days === null ? null : S().shiftDays(S().today(), cursor)
      };
    });

    const totalLeft = rows.reduce((s, r) => s + Math.max(0, r.total - r.done), 0);
    return { rows, perWeek, totalLeft, finish: rows.length ? rows[rows.length - 1].finish : null };
  };

  /* ==========================================================================
     Форматирование
     ========================================================================== */

  function human(dateStr) {
    const d = S().parseYmd(dateStr);
    if (!d) return dateStr;
    return d.getDate() + ' ' + MONTHS_GEN[d.getMonth()] + ' ' + d.getFullYear();
  }

  function humanShort(dateStr) {
    const d = S().parseYmd(dateStr);
    if (!d) return dateStr;
    return d.getDate() + ' ' + MONTHS_GEN[d.getMonth()];
  }

  Sch.human = human;

  /* ==========================================================================
     Теплокарта
     ========================================================================== */

  function heatmap(weeks) {
    const today = S().today();
    const todayD = S().parseYmd(today);

    // Докручиваем до конца недели (воскресенье), чтобы столбцы были ровные.
    const tailPad = (7 - todayD.getDay()) % 7;
    const lastDay = S().shiftDays(today, tailPad);
    const firstDay = S().shiftDays(lastDay, -(weeks * 7 - 1));

    const grid = U.el('div.heat');
    const days = S().dayRange(firstDay, lastDay);

    // Подписи месяцев над столбцами
    const months = U.el('div.heat__months');
    let lastMonth = -1;
    for (let w = 0; w < weeks; w++) {
      const d = S().parseYmd(days[w * 7].date);
      const label = d.getMonth() !== lastMonth ? MONTHS[d.getMonth()] : '';
      lastMonth = d.getMonth();
      months.appendChild(U.el('span.heat__month', { text: label }));
    }

    const body = U.el('div.heat__body');
    const labels = U.el('div.heat__wd');
    [1, 3, 5].forEach(i => {
      const cell = U.el('span.heat__wdlabel', { text: WD_SHORT[i] });
      cell.style.gridRow = String(i + 1);
      labels.appendChild(cell);
    });
    body.appendChild(labels);

    const cells = U.el('div.heat__grid');
    days.forEach(({ date }) => {
      const st = Sch.dayStatus(date);
      const future = date > today;
      let cls = '.heat__cell';
      if (future) cls += '.heat__cell--future';
      else if (st.met) cls += '.heat__cell--l3';
      else if (st.minutes >= 15 || st.lessons) cls += '.heat__cell--l2';
      else if (st.touched) cls += '.heat__cell--l1';
      else if (st.planned) cls += '.heat__cell--miss';

      const title = human(date) + ' · ' + WD_FULL[S().parseYmd(date).getDay()] +
        (future ? '' :
          '\n' + st.minutes + ' мин, уроков: ' + st.lessons +
          (st.planned ? (st.met ? '\nнорма выполнена' : '\nучебный день, норма не выполнена') : '\nвыходной'));
      cells.appendChild(U.el('div' + cls, { title }));
    });

    body.appendChild(cells);
    grid.appendChild(months);
    grid.appendChild(body);
    return grid;
  }

  /* ==========================================================================
     Компактная сводка для правой панели урока
     ========================================================================== */

  Sch.renderStrip = function (host) {
    const cfg = Sch.cfg();
    const st = Sch.dayStatus(S().today());
    const streak = Sch.streak();

    const box = U.el('div');

    const pctL = cfg.lessonsPerDay ? Math.min(100, 100 * st.lessons / cfg.lessonsPerDay) : 0;
    const pctM = cfg.minutesPerDay ? Math.min(100, 100 * st.minutes / cfg.minutesPerDay) : 0;
    const pct = Math.max(pctL, pctM);

    box.appendChild(U.el('div.pg__bar',
      U.el('div.pg__fill', { style: { width: pct + '%', background: st.met ? 'var(--green)' : 'var(--orange)' } })));
    box.appendChild(U.el('div.pg__pct', {
      text: st.planned
        ? (st.met ? 'норма на сегодня выполнена' : 'сегодня: ' + st.lessons + '/' + cfg.lessonsPerDay +
                    ' ур., ' + st.minutes + '/' + cfg.minutesPerDay + ' мин')
        : 'сегодня выходной по расписанию'
    }));

    box.appendChild(U.el('div.pace', { style: { marginTop: '10px' } },
      U.el('div.pace__row', U.el('span', { text: 'Серия' }),
        U.el('b', { text: streak + ' ' + U.plural(streak, 'день', 'дня', 'дней') })),
      U.el('div.pace__row', U.el('span', { text: 'За неделю' }),
        U.el('b', { text: Sch.window(7).lessons + ' ур.' }))
    ));

    box.appendChild(U.el('button.btn.btn--ghost.btn--sm.btn--block', {
      style: { marginTop: '10px' },
      onclick: () => { location.hash = '#/schedule'; }
    }, 'Расписание'));

    host.appendChild(box);
    return box;
  };

  /* ==========================================================================
     Страница «Расписание»
     ========================================================================== */

  Sch.renderPage = function (host) {
    const cfg = Sch.cfg();
    const page = U.el('div.page');
    host.appendChild(page);

    const rerender = () => { U.clear(host); Sch.renderPage(host); };

    page.appendChild(U.el('div.hero',
      U.el('h1', { text: 'Расписание' }),
      U.el('p', { text:
        'Учебные дни, дневная норма и посуточный учёт. Ничего не блокируется — ' +
        'расписание считает, держишь ли ты собственный план, и когда при таком темпе ' +
        'закончится очередь модулей.' })
    ));

    /* ---- сводка ---- */

    const today = Sch.dayStatus(S().today());
    const streak = Sch.streak();
    const w7 = Sch.window(7);
    const w30 = Sch.window(30);
    const bal = Sch.balance();

    page.appendChild(U.el('div.stats',
      U.el('div.stat',
        U.el('div.stat__n', { text: String(streak), style: { color: streak ? 'var(--green)' : 'var(--fg-faint)' } }),
        U.el('div.stat__l', { text: 'дней подряд' })),
      U.el('div.stat',
        U.el('div.stat__n', { text: String(w7.lessons) }),
        U.el('div.stat__l', { text: 'уроков за неделю' })),
      U.el('div.stat',
        U.el('div.stat__n', { text: String(Math.round(w30.minutes / 60)) }),
        U.el('div.stat__l', { text: 'часов за 30 дней' })),
      U.el('div.stat',
        U.el('div.stat__n', {
          text: bal ? (bal.delta >= 0 ? '+' + bal.delta : String(Math.abs(bal.delta))) : '—',
          style: { color: !bal ? 'var(--fg-faint)' : (bal.delta >= 0 ? 'var(--green)' : 'var(--orange)') }
        }),
        U.el('div.stat__l', { text: !bal ? 'план не начат'
          : (bal.delta < 0 ? 'уроков в долгу' : 'уроков сверх плана') }))
    ));

    /* ---- сегодня ---- */

    const sec1 = U.el('div.sec.sec--summary');
    sec1.appendChild(U.el('div.sec__head',
      U.el('div.sec__num', { text: '1' }),
      U.el('h2.sec__title', { text: 'Сегодня' }),
      U.el('span.sec__est', { text: human(S().today()) + ' · ' + WD_FULL[new Date().getDay()] })
    ));

    const normBox = U.el('div.norm');
    if (!today.planned) {
      normBox.appendChild(U.el('div.norm__big', { text: 'Выходной по расписанию' }));
      normBox.appendChild(U.el('div.faint', { text:
        'Заниматься никто не запрещает — такой день просто не учитывается в серии.' }));
    } else {
      normBox.appendChild(U.el('div.norm__big', {
        text: today.met ? 'Норма выполнена' : 'Норма на сегодня',
        style: { color: today.met ? 'var(--green)' : 'var(--fg-strong)' }
      }));
      normBox.appendChild(U.el('div.norm__rows',
        U.el('div.norm__row',
          U.el('span', { text: 'Уроков' }),
          U.el('b', { text: today.lessons + ' / ' + cfg.lessonsPerDay })),
        U.el('div.norm__row',
          U.el('span', { text: 'Минут' }),
          U.el('b', { text: today.minutes + ' / ' + cfg.minutesPerDay })),
        U.el('div.norm__row',
          U.el('span', { text: 'Задач и заданий' }),
          U.el('b', { text: String(today.activity) }))
      ));
      normBox.appendChild(U.el('div.faint', { style: { marginTop: '8px', fontSize: '12px' },
        text: 'День засчитан, если выполнено любое из двух: норма уроков или норма минут.' }));
    }
    sec1.appendChild(normBox);
    page.appendChild(sec1);

    /* ---- настройка ---- */

    const sec2 = U.el('div.sec.sec--summary');
    sec2.appendChild(U.el('div.sec__head',
      U.el('div.sec__num', { text: '2' }),
      U.el('h2.sec__title', { text: 'Учебные дни и норма' })
    ));

    const wdRow = U.el('div.wdays');
    [1, 2, 3, 4, 5, 6, 0].forEach(i => {
      const on = cfg.weekdays.indexOf(i) !== -1;
      const b = U.el('button.wday' + (on ? '.wday--on' : ''), { text: WD_SHORT[i] });
      b.addEventListener('click', () => {
        const set = new Set(cfg.weekdays);
        if (set.has(i)) set.delete(i); else set.add(i);
        S().setSchedule({ weekdays: Array.from(set).sort() });
        rerender();
      });
      wdRow.appendChild(b);
    });

    function numField(label, value, min, max, key, hint) {
      const inp = U.el('input', { type: 'number', min, max, value: String(value) });
      inp.addEventListener('change', () => {
        let v = parseInt(inp.value, 10);
        if (!Number.isFinite(v)) v = value;
        v = Math.max(min, Math.min(max, v));
        S().setSchedule({ [key]: v });
        rerender();
      });
      return U.el('div.field',
        U.el('label', { text: label }), inp,
        hint ? U.el('div.field__hint', { text: hint }) : null);
    }

    const startInp = U.el('input', { type: 'date', value: cfg.startDate || S().today() });
    startInp.addEventListener('change', () => {
      if (startInp.value) { S().setSchedule({ startDate: startInp.value }); rerender(); }
    });

    sec2.appendChild(U.el('div.settings-grid',
      U.el('div',
        U.el('label.field__label', { text: 'Дни занятий' }),
        wdRow,
        U.el('div.field__hint', { style: { marginTop: '8px' },
          text: 'Только в эти дни считается серия и накапливается план.' })),
      U.el('div',
        numField('Уроков в день', cfg.lessonsPerDay, 1, 8, 'lessonsPerDay'),
        numField('Минут в день', cfg.minutesPerDay, 10, 480, 'minutesPerDay',
                 'Академический час — 45 минут.'),
        U.el('div.field',
          U.el('label', { text: 'Начало обучения' }), startInp,
          U.el('div.field__hint', { text: 'От этой даты считается долг или опережение.' }))
      )
    ));

    const pace = Sch.pace();
    sec2.appendChild(U.el('div.callout.callout--note',
      U.el('div.callout__label', { text: 'Темп' }),
      U.el('div.prose', {
        html: 'По плану — <b>' + pace.planned + '</b> ' +
              U.plural(pace.planned, 'урок', 'урока', 'уроков') + ' в неделю. ' +
              (pace.hasData
                ? 'По факту за последний месяц — <b>' + pace.actual.toFixed(1) + '</b> в неделю.'
                : 'Фактического темпа пока нет — позанимайся несколько дней, и он появится.')
      })
    ));
    page.appendChild(sec2);

    /* ---- теплокарта ---- */

    const sec3 = U.el('div.sec.sec--summary');
    sec3.appendChild(U.el('div.sec__head',
      U.el('div.sec__num', { text: '3' }),
      U.el('h2.sec__title', { text: 'Прогресс по дням' }),
      U.el('span.sec__est', { text: 'последние 26 недель' })
    ));
    sec3.appendChild(heatmap(26));
    sec3.appendChild(U.el('div.heat__legend',
      U.el('span.faint', { text: 'меньше' }),
      U.el('span.heat__cell.heat__cell--miss'),
      U.el('span.heat__cell.heat__cell--l1'),
      U.el('span.heat__cell.heat__cell--l2'),
      U.el('span.heat__cell.heat__cell--l3'),
      U.el('span.faint', { text: 'больше' }),
      U.el('span.faint', { style: { marginLeft: 'auto' },
        text: 'тусклая рамка — учебный день без занятий' })
    ));
    page.appendChild(sec3);

    /* ---- неделя ---- */

    const sec4 = U.el('div.sec.sec--summary');
    sec4.appendChild(U.el('div.sec__head',
      U.el('div.sec__num', { text: '4' }),
      U.el('h2.sec__title', { text: 'Текущая неделя' })
    ));

    const now = new Date();
    const mondayOffset = (now.getDay() + 6) % 7;
    const monday = S().shiftDays(S().today(), -mondayOffset);
    const weekRow = U.el('div.week');
    for (let i = 0; i < 7; i++) {
      const date = S().shiftDays(monday, i);
      const st = Sch.dayStatus(date);
      const isToday = date === S().today();
      const cls = '.wcard' + (isToday ? '.wcard--today' : '') +
                  (!st.planned ? '.wcard--off' : (st.met ? '.wcard--met' : ''));
      weekRow.appendChild(U.el('div' + cls,
        U.el('div.wcard__wd', { text: WD_SHORT[S().parseYmd(date).getDay()] }),
        U.el('div.wcard__date', { text: humanShort(date) }),
        U.el('div.wcard__val', { text: st.planned ? (st.lessons + ' ур.') : '—' }),
        U.el('div.wcard__min', { text: st.minutes ? st.minutes + ' мин' : '' })
      ));
    }
    sec4.appendChild(weekRow);
    page.appendChild(sec4);

    /* ---- учебный план ---- */

    const sec5 = U.el('div.sec.sec--summary');
    sec5.appendChild(U.el('div.sec__head',
      U.el('div.sec__num', { text: '5' }),
      U.el('h2.sec__title', { text: 'Учебный план' }),
      U.el('span.sec__est', { text: cfg.queue.length + ' ' + U.plural(cfg.queue.length, 'модуль', 'модуля', 'модулей') })
    ));

    sec5.appendChild(U.el('div.prose', {
      html: 'Очередь модулей в том порядке, в каком собираешься их проходить. ' +
            'Сроки — прогноз по темпу, а не обязательство. У ненаписанных модулей ' +
            'берётся оценка числа уроков из реестра, она помечена значком <code>≈</code>.'
    }));

    const fc = Sch.forecast();

    if (!fc.rows.length) {
      sec5.appendChild(U.el('div.callout.callout--note',
        U.el('div.prose', { text: 'План пуст. Добавь модули из списка ниже.' })));
    } else {
      const list = U.el('div.plan');
      fc.rows.forEach((r, i) => {
        const row = U.el('div.plan__row',
          U.el('span.plan__n', { text: String(i + 1) }),
          U.el('span.branch__mark', { style: { background: MLP.registry.branchColor(r.branch) } }),
          U.el('span.plan__title', { text: r.title }),
          U.el('span.plan__size', {
            text: (r.exact ? '' : '≈') + r.total + ' ур.' + (r.done ? ' · ' + r.done + ' пройдено' : '')
          }),
          U.el('span.plan__date', { text: r.finish ? 'до ' + humanShort(r.finish) : '—' }),
          U.el('span.plan__acts',
            U.el('button.btn.btn--sm.btn--ghost', {
              title: 'выше', onclick: () => { S().queueMove(r.id, -1); rerender(); }
            }, '↑'),
            U.el('button.btn.btn--sm.btn--ghost', {
              title: 'ниже', onclick: () => { S().queueMove(r.id, +1); rerender(); }
            }, '↓'),
            U.el('button.btn.btn--sm.btn--danger', {
              title: 'убрать', onclick: () => { S().queueRemove(r.id); rerender(); }
            }, '×')
          )
        );
        list.appendChild(row);
      });
      sec5.appendChild(list);

      sec5.appendChild(U.el('div.callout.callout--definition',
        U.el('div.callout__label', { text: 'Прогноз' }),
        U.el('div.prose', {
          html: 'Осталось <b>' + fc.totalLeft + '</b> ' +
                U.plural(fc.totalLeft, 'урок', 'урока', 'уроков') +
                ' при темпе <b>' + fc.perWeek.toFixed(1) + '</b> в неделю. ' +
                (fc.finish ? 'Ориентировочное завершение плана — <b>' + human(fc.finish) + '</b>.' : '')
        })
      ));
    }

    /* добавление модулей в план */
    const inQueue = new Set(cfg.queue);
    const available = MLP.registry.catalog.filter(m => !inQueue.has(m.id));
    const picker = U.el('select.picker');
    picker.appendChild(U.el('option', { value: '' }, '— добавить модуль в план —'));
    MLP.registry.branches.forEach(b => {
      const mods = available.filter(m => m.branch === b.id);
      if (!mods.length) return;
      const group = U.el('optgroup', { label: b.title });
      mods.forEach(m => group.appendChild(U.el('option', { value: m.id },
        m.title + '  (' + (m.track === 'full' ? 'полный' : 'база') + ', ≈' + (m.estLessons || 8) + ' ур.)')));
      picker.appendChild(group);
    });
    picker.addEventListener('change', () => {
      if (!picker.value) return;
      S().queueAdd(picker.value);
      rerender();
    });

    const planReady = MLP.curriculum && MLP.curriculum.ready();

    sec5.appendChild(U.el('div.row', { style: { marginTop: '14px' } },
      picker,
      planReady ? U.el('button.btn.btn--ghost.btn--sm', {
        title: 'Очередь ПЕРЕСТРАИВАЕТСЯ по ступеням 0–18. Прежний порядок будет заменён',
        onclick: () => {
          // Именно перезаписываем: дописывать к старой очереди бессмысленно,
          // тогда порядок лестницы теряется.
          S().queueSet(MLP.curriculum.orderedModules(S().deep()).map(x => x.id));
          rerender();
        }
      }, S().deep() ? 'Перестроить по учебному плану (с углублением)'
                    : 'Перестроить по учебному плану (основной путь)') : null,
      cfg.queue.length ? U.el('button.btn.btn--danger.btn--sm', {
        onclick: () => { cfg.queue.slice().forEach(id => S().queueRemove(id)); rerender(); }
      }, 'Очистить план') : null
    ));

    if (planReady) {
      sec5.appendChild(U.el('div.field__hint', { style: { marginTop: '8px' },
        text: 'Кнопка перестраивает очередь целиком в порядке ступеней 0–18, ' +
              'а не дописывает к существующей. Переключатель «С углублением / ' +
              'Только основной путь» — слева над деревом, он же решает, попадут ли ' +
              'в план углублённые модули.' }));
    }

    page.appendChild(sec5);
    return page;
  };

  MLP.schedule = Sch;
})(window.MLP);
