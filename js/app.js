/* ============================================================================
   app.js — сборка платформы: маршрутизация, дерево программы, каталог,
   настройки, секундомер.
   ========================================================================== */

(function (MLP) {
  'use strict';

  const U = MLP.util;

  const App = {
    current: null,        // {moduleId, lessonId, pack, lesson, section}
    _tick: null,
    _accrued: 0
  };

  /* ==========================================================================
     Секундомер урока
     ========================================================================== */

  function startTimer() {
    stopTimer();
    App._accrued = 0;
    App._tick = setInterval(() => {
      if (document.hidden || !App.current) return;
      App._accrued++;
      const rec = MLP.state.lesson(App.current.moduleId, App.current.lessonId);
      const shown = (rec.timeSpent || 0) + App._accrued;
      if (App.current.ctx && App.current.ctx.timerEl) {
        App.current.ctx.timerEl.textContent = U.mmss(shown);
      }
      if (App._accrued >= 15) {          // пишем в хранилище раз в 15 секунд
        MLP.state.addTime(App.current.moduleId, App.current.lessonId, App._accrued);
        App._accrued = 0;
      }
    }, 1000);
  }

  function stopTimer() {
    if (App._tick) clearInterval(App._tick);
    App._tick = null;
    if (App._accrued && App.current) {
      MLP.state.addTime(App.current.moduleId, App.current.lessonId, App._accrued);
      App._accrued = 0;
    }
  }

  window.addEventListener('beforeunload', stopTimer);

  /* ==========================================================================
     Дерево программы
     ========================================================================== */

  function lessonRow(moduleId, lesson, active) {
    const done = MLP.state.isDone(moduleId, lesson.id);
    const started = MLP.state.isStarted(moduleId, lesson.id);
    const cls = '.lesson' +
      (active ? '.lesson--active' : '') +
      (done ? '.lesson--done' : (started ? '.lesson--started' : ''));

    return U.el('div' + cls, {
      onclick: () => App.openLesson(moduleId, lesson.id),
      title: lesson.title
    },
      U.el('span.lesson__state', { text: done ? '✓' : (started ? '◐' : '○') }),
      U.el('span.lesson__name', { text: lesson.title }),
      lesson.level === 'deep' ? U.el('span.tag.tag--deep', { text: 'угл' }) : null
    );
  }

  function moduleNode(entry, role) {
    const isOpen = MLP.state.isModuleOpen(entry.id);
    const planned = entry.status !== 'ready';

    const caret = U.el('span.mod__caret' + (isOpen ? '.mod__caret--open' : ''), { text: '▶' });

    const head = U.el('div.mod__head',
      caret,
      U.el('span.mod__name', { text: entry.title }),
      role === 'deep' ? U.el('span.tag.tag--deep', { text: 'угл' }) : null,
      planned ? U.el('span.tag.tag--planned', { text: 'план' }) : null,
      entry.source === 'imported' ? U.el('span.tag.tag--wip', { text: 'импорт' }) : null
    );

    const kids = U.el('div', { hidden: !isOpen });
    const wrap = U.el('div.mod' + (planned ? '.mod--planned' : ''), head, kids);

    async function fill() {
      U.clear(kids);
      if (planned && !MLP.registry.isLoaded(entry.id)) {
        kids.appendChild(U.el('div.sect__head', { text: 'модуль ещё не написан' }));
        return;
      }
      kids.appendChild(U.el('div.sect__head', { text: 'загружаю…' }));
      try {
        const pack = await MLP.registry.loadModule(entry.id);
        U.clear(kids);
        pack.sections.forEach(s => {
          kids.appendChild(U.el('div.sect__head', { text: s.title }));
          s.lessons.forEach(l => {
            const active = App.current &&
              App.current.moduleId === entry.id && App.current.lessonId === l.id;
            kids.appendChild(lessonRow(entry.id, l, active));
          });
        });
        if (pack.exam) {
          const ex = MLP.state.peekExam(entry.id);
          const active = App.current && App.current.examOf === entry.id;
          kids.appendChild(U.el('div.lesson.lesson--exam' +
            (active ? '.lesson--active' : '') + (ex && ex.passed ? '.lesson--done' : ''), {
              onclick: () => { location.hash = coursePrefix() + 'exam/' + encodeURIComponent(entry.id); },
              title: pack.exam.title || 'Контрольная работа по модулю'
            },
            U.el('span.lesson__state', { text: ex && ex.passed ? '✓' : '★' }),
            U.el('span.lesson__name', { text: pack.exam.title || 'Контрольная работа' })
          ));
        }
      } catch (e) {
        U.clear(kids);
        kids.appendChild(U.el('div.sect__head', { text: 'ошибка загрузки' }));
        console.error(e);
      }
    }

    head.addEventListener('click', () => {
      const nowOpen = MLP.state.toggleModule(entry.id);
      kids.hidden = !nowOpen;
      caret.classList.toggle('mod__caret--open', nowOpen);
      if (nowOpen && !kids.childElementCount) fill();
    });

    if (isOpen) fill();
    return wrap;
  }

  /* ---------- вид «Предметы»: ветки A–E ---------- */

  function buildTreeBySubject(host) {
    const track = MLP.state.track();
    const branches = MLP.registry.branches.length
      ? MLP.registry.branches
      : [{ id: '?', title: 'Модули' }];

    let shown = 0;

    branches.forEach(b => {
      const mods = MLP.registry.catalog
        .filter(m => (m.branch || '?') === b.id)
        .filter(m => track === 'all' || (m.track || 'base') === track);

      if (!mods.length) return;
      shown += mods.length;

      const wrap = U.el('div.branch');
      wrap.appendChild(U.el('div.branch__head',
        U.el('span.branch__mark', { style: { background: b.color || '#4a4a52' } }),
        U.el('span', { text: b.title })
      ));
      mods.forEach(m => {
        const place = MLP.curriculum.ready() ? MLP.curriculum.placeOf(m.id) : null;
        wrap.appendChild(moduleNode(m, place && place.role));
      });
      host.appendChild(wrap);
    });

    if (!shown) {
      host.appendChild(U.el('div.nav-empty', { text: 'В этом треке пока нет модулей.' }));
    }
  }

  /* ---------- вид «Учебный план»: ступени 0–18 ---------- */

  function stageNode(stage, deep) {
    const isOpen = MLP.state.isStageOpen(stage.n);
    const st = MLP.curriculum.stageStats(stage.n, deep);
    const mods = MLP.curriculum.modulesOf(stage.n, deep);

    const caret = U.el('span.mod__caret' + (isOpen ? '.mod__caret--open' : ''), { text: '▶' });

    const head = U.el('div.lstage__head' + (st.complete ? '.lstage__head--done' : ''),
      caret,
      U.el('span.lstage__n', { text: String(stage.n) }),
      U.el('span.lstage__name', { text: stage.title }),
      stage.milestone ? U.el('span.lstage__star', { title: 'веха', text: '★' }) : null,
      U.el('span.lstage__pct', { text: st.done + '/' + st.lessons })
    );

    const kids = U.el('div', { hidden: !isOpen });
    if (stage.outcome) {
      kids.appendChild(U.el('div.lstage__out', { text: stage.outcome }));
    }
    mods.forEach(m => {
      const place = MLP.curriculum.placeOf(m.id);
      kids.appendChild(moduleNode(m, place && place.role));
    });
    if (!mods.length) {
      kids.appendChild(U.el('div.sect__head', { text: 'нет модулей в этом режиме' }));
    }

    head.addEventListener('click', () => {
      const on = MLP.state.toggleStage(stage.n);
      kids.hidden = !on;
      caret.classList.toggle('mod__caret--open', on);
    });

    const bar = U.el('div.lstage__bar', U.el('div.lstage__fill', { style: { width: st.pct + '%' } }));
    return U.el('div.stagebox', head, bar, kids);
  }

  function buildTreeByPlan(host) {
    if (!MLP.curriculum.ready()) {
      host.appendChild(U.el('div.nav-empty', {
        text: 'Учебный план не загрузился. Проверь data/curriculum.json — пока работает только вид «Предметы».'
      }));
      return;
    }

    const deep = MLP.state.deep();
    const current = MLP.curriculum.currentStage(deep);

    MLP.curriculum.parts.forEach(part => {
      const stages = MLP.curriculum.stages.filter(s => s.part === part.id);
      if (!stages.length) return;

      const wrap = U.el('div.branch');
      wrap.appendChild(U.el('div.branch__head',
        U.el('span.branch__mark', { style: { background: part.color || '#4a4a52' } }),
        U.el('span', { text: part.id + '. ' + part.title })
      ));
      stages.forEach(s => {
        const node = stageNode(s, deep);
        if (s.n === current) node.classList.add('stagebox--current');
        wrap.appendChild(node);
      });
      host.appendChild(wrap);
    });
  }

  function buildTree() {
    const host = U.clear(U.$('#navTree'));
    buildFilters();
    if (MLP.state.view() === 'plan') buildTreeByPlan(host);
    else buildTreeBySubject(host);
  }

  /* ---------- фильтр под текущий вид ---------- */

  function buildFilters() {
    const host = U.clear(U.$('#trackFilter'));
    const plan = MLP.state.view() === 'plan';

    const opts = plan
      ? [{ k: 'deep-on', label: 'С углублением', on: MLP.state.deep() },
         { k: 'deep-off', label: 'Только основной путь', on: !MLP.state.deep() }]
      : [{ k: 'all', label: 'Все', on: MLP.state.track() === 'all' },
         { k: 'base', label: 'База', on: MLP.state.track() === 'base' },
         { k: 'full', label: 'Полный курс', on: MLP.state.track() === 'full' }];

    opts.forEach(o => {
      const chip = U.el('button.chip' + (o.on ? '.chip--on' : ''), { text: o.label });
      chip.addEventListener('click', () => {
        if (plan) MLP.state.setDeep(o.k === 'deep-on');
        else MLP.state.setTrack(o.k);
        buildTree();
      });
      host.appendChild(chip);
    });
  }

  App.refreshTree = buildTree;

  /* ==========================================================================
     Поиск по урокам
     ========================================================================== */

  function runSearch(q) {
    const host = U.clear(U.$('#navTree'));
    const hits = MLP.registry.searchLessons(q);

    if (!hits.length) {
      host.appendChild(U.el('div.nav-empty', {
        text: 'Ничего не нашлось. Поиск идёт только по загруженным модулям — ' +
              'раскрой нужный модуль в дереве, чтобы он попал в индекс.'
      }));
      return;
    }

    const byModule = {};
    hits.forEach(h => {
      (byModule[h.moduleId] = byModule[h.moduleId] || { title: h.moduleTitle, items: [] }).items.push(h);
    });

    Object.keys(byModule).forEach(mid => {
      const g = byModule[mid];
      host.appendChild(U.el('div.sect__head', { text: g.title }));
      g.items.forEach(h => host.appendChild(lessonRow(mid, h.lesson, false)));
    });
  }

  /* ==========================================================================
     Каталог
     ========================================================================== */

  function renderCatalog() {
    stopTimer();
    App.current = null;

    const host = U.clear(U.$('#content'));
    const page = U.el('div.page');
    host.appendChild(page);
    U.clear(U.$('#progressPanel'));

    const cat = MLP.registry.catalog;
    const ready = cat.filter(m => m.status === 'ready');
    const planned = cat.filter(m => m.status !== 'ready');

    const planView = MLP.state.view() === 'plan' && MLP.curriculum.ready();

    page.appendChild(U.el('div.hero',
      U.el('h1', { text: planView
        ? (MLP.curriculum.data.title || 'Учебный план')
        : 'Каталог по предметам' }),
      U.el('p', { text: planView
        ? 'Лестница из ступеней, строго по порядку. Каждая ступень — законченная ' +
          'способность. Внутри ступени модули можно проходить параллельно, между ' +
          'ступенями — нет. Обоснование порядка в CURRICULUM.md.'
        : 'Те же модули, но сгруппированные по предметам, а не по очереди прохождения. ' +
          'Удобно, когда нужно найти конкретную тему или посмотреть, что вообще есть.' }),
      U.el('p.faint', { text: planView
        ? 'Переключатель структуры — слева над деревом. Фильтр «Только основной путь» ' +
          'скрывает углублённые модули: программа сжимается с 827 уроков до 512.'
        : 'Модули со статусом «план» объявлены в дорожной карте, но ещё не написаны — ' +
          'они видны, чтобы вся программа была перед глазами целиком.' })
    ));

    let totalLessons = 0, doneLessons = 0;
    Object.keys(MLP.registry.packs).forEach(mid => {
      const ids = MLP.registry.lessonIds(mid);
      const st = MLP.state.moduleStats(mid, ids);
      totalLessons += st.total;
      doneLessons += st.done;
    });

    if (planView) {
      const deep = MLP.state.deep();
      const t = MLP.curriculum.totals(deep);
      const cur = MLP.curriculum.currentStage(deep);
      const curStage = MLP.curriculum.stage(cur);
      page.appendChild(U.el('div.stats',
        U.el('div.stat',
          U.el('div.stat__n', { text: String(cur), style: { color: 'var(--orange)' } }),
          U.el('div.stat__l', { text: 'текущая ступень' })),
        U.el('div.stat',
          U.el('div.stat__n', { text: String(MLP.curriculum.stages.length) }),
          U.el('div.stat__l', { text: 'ступеней всего' })),
        U.el('div.stat',
          U.el('div.stat__n', { text: String(t.lessons) }),
          U.el('div.stat__l', { text: deep ? 'уроков с углублением' : 'уроков основного пути' })),
        U.el('div.stat',
          U.el('div.stat__n', { text: t.done + ' · ' + t.pct + '%' }),
          U.el('div.stat__l', { text: 'пройдено' }))
      ));
      if (curStage) {
        page.appendChild(U.el('div.callout.callout--note', { style: { marginBottom: '26px' } },
          U.el('div.callout__label', { text: 'Сейчас ты здесь' }),
          U.el('div.prose', {
            html: '<b>Ступень ' + cur + ' · ' + U.esc(curStage.title) + '</b><br>' +
                  U.esc(curStage.outcome || '')
          })));
      }
    } else {
      page.appendChild(U.el('div.stats',
        U.el('div.stat', U.el('div.stat__n', { text: String(ready.length) }), U.el('div.stat__l', { text: 'модулей готово' })),
        U.el('div.stat', U.el('div.stat__n', { text: String(planned.length) }), U.el('div.stat__l', { text: 'в дорожной карте' })),
        U.el('div.stat', U.el('div.stat__n', { text: String(totalLessons) }), U.el('div.stat__l', { text: 'уроков загружено' })),
        U.el('div.stat', U.el('div.stat__n', { text: String(doneLessons) }), U.el('div.stat__l', { text: 'уроков пройдено' }))
      ));
    }

    if (MLP.state.view() === 'plan' && MLP.curriculum.ready()) catalogByPlan(page);
    else catalogBySubject(page, cat);
  }

  function moduleCard(m, role) {
    const isReady = m.status === 'ready';
    const card = U.el('div.mcard' + (isReady ? '.mcard--ready' : '.mcard--planned'));
    card.appendChild(U.el('div.mcard__top',
      U.el('span.tag.tag--' + (isReady ? 'ready' : 'planned'), { text: isReady ? 'готов' : 'план' }),
      role
        ? U.el('span.tag.tag--' + (role === 'deep' ? 'deep' : 'base'),
            { text: role === 'deep' ? 'углубление' : 'основной путь' })
        : U.el('span.tag.tag--' + (m.track === 'full' ? 'full' : 'base'),
            { text: m.track === 'full' ? 'полный' : 'база' }),
      U.el('span.faint', { style: { marginLeft: 'auto', fontFamily: 'var(--font-mono)', fontSize: '10px' },
        text: '≈' + (m.estLessons || 8) + ' ур.' })
    ));
    card.appendChild(U.el('div.mcard__title', { text: m.title }));
    if (m.description) card.appendChild(U.el('div.mcard__desc', { text: m.description }));
    if (m.sources && m.sources.length) {
      card.appendChild(U.el('div.mcard__src', {
        text: m.sources.map(s => (s.author ? s.author + ', ' : '') + s.title).join(' · ')
      }));
    }
    if (isReady) card.addEventListener('click', () => App.openModule(m.id));
    return card;
  }

  function catalogBySubject(page, cat) {
    const branches = MLP.registry.branches.length ? MLP.registry.branches : [{ id: '?', title: 'Модули' }];

    branches.forEach(b => {
      const mods = cat.filter(m => (m.branch || '?') === b.id);
      if (!mods.length) return;

      const sec = U.el('div.catalog__branch');
      sec.appendChild(U.el('div.catalog__bh',
        U.el('span.branch__mark', { style: { background: b.color || '#4a4a52' } }),
        U.el('span', { text: b.title }),
        U.el('span.faint', { style: { marginLeft: 'auto', fontFamily: 'var(--font-mono)', fontSize: '11px' },
          text: mods.filter(m => m.status === 'ready').length + ' / ' + mods.length })
      ));

      const grid = U.el('div.catalog__grid');
      mods.forEach(m => {
        const place = MLP.curriculum.ready() ? MLP.curriculum.placeOf(m.id) : null;
        grid.appendChild(moduleCard(m, place && place.role));
      });
      sec.appendChild(grid);
      page.appendChild(sec);
    });
  }

  function catalogByPlan(page) {
    const deep = MLP.state.deep();
    const current = MLP.curriculum.currentStage(deep);

    MLP.curriculum.parts.forEach(part => {
      const stages = MLP.curriculum.stages.filter(s => s.part === part.id);
      if (!stages.length) return;

      const sec = U.el('div.catalog__branch');
      sec.appendChild(U.el('div.catalog__bh',
        U.el('span.branch__mark', { style: { background: part.color || '#4a4a52' } }),
        U.el('span', { text: 'Часть ' + part.id + '. ' + part.title })
      ));

      stages.forEach(s => {
        const st = MLP.curriculum.stageStats(s.n, deep);
        const box = U.el('div.stagecard' + (s.n === current ? '.stagecard--current' : ''));

        box.appendChild(U.el('div.stagecard__head',
          U.el('span.stagecard__n', { text: String(s.n) }),
          U.el('div',
            U.el('div.stagecard__title',
              U.el('span', { text: s.title }),
              s.milestone ? U.el('span.lstage__star', { title: 'веха', text: '★' }) : null),
            U.el('div.stagecard__out', { text: s.outcome || '' })),
          U.el('span.stagecard__meta', {
            text: st.done + ' / ' + st.lessons + ' ур.'
          })
        ));

        if (s.why) box.appendChild(U.el('div.stagecard__why', { text: s.why }));

        box.appendChild(U.el('div.lstage__bar',
          U.el('div.lstage__fill', { style: { width: st.pct + '%' } })));

        const grid = U.el('div.catalog__grid', { style: { marginTop: '12px' } });
        MLP.curriculum.modulesOf(s.n, deep).forEach(m => {
          const place = MLP.curriculum.placeOf(m.id);
          grid.appendChild(moduleCard(m, place && place.role));
        });
        box.appendChild(grid);

        sec.appendChild(box);
      });

      page.appendChild(sec);
    });

    if (MLP.curriculum.orphans && MLP.curriculum.orphans.length) {
      page.appendChild(U.el('div.callout.callout--warn',
        U.el('div.callout__label', { text: 'Вне плана' }),
        U.el('div.prose', {
          text: 'Эти модули объявлены в каталоге, но не попали ни на одну ступень: ' +
                MLP.curriculum.orphans.join(', ') + '. Их не будет в очереди обучения.'
        })));
    }
  }

  /* ==========================================================================
     Маршрутизация
     ========================================================================== */

  App.openModule = async function (moduleId) {
    try {
      const pack = await MLP.registry.loadModule(moduleId);
      MLP.state.toggleModule(moduleId, true);
      buildTree();
      const first = MLP.registry.lessonIds(moduleId)[0];
      if (first) App.openLesson(moduleId, first);
    } catch (e) {
      showError(e);
    }
  };

  // '#/' в один курс — как раньше; при нескольких курсах ссылка явно несёт
  // id курса, чтобы не зависеть от того, что сейчас "текущее" в localStorage.
  function coursePrefix() {
    return (MLP.courses.list.length > 1)
      ? '#/' + encodeURIComponent(MLP.courses.current()) + '/'
      : '#/';
  }

  App.openLesson = function (moduleId, lessonId) {
    location.hash = coursePrefix() + encodeURIComponent(moduleId) + '/' + encodeURIComponent(lessonId);
  };

  App.openCatalog = function () { location.hash = coursePrefix() + 'catalog'; };

  function simplePage(title, renderFn) {
    stopTimer();
    App.current = null;
    const host = U.clear(U.$('#content'));
    U.clear(U.$('#progressPanel'));
    try {
      renderFn(host);
    } catch (e) {
      showError(e);
      return;
    }
    host.scrollTop = 0;
    U.typeset(host);
    void title;
  }

  async function route() {
    const hash = location.hash.replace(/^#\/?/, '');
    let parts = hash.split('/').filter(Boolean).map(decodeURIComponent);

    // Совместимость: если первый сегмент — известный id курса, это новая
    // 3-сегментная схема #/<courseId>/... — снимаем его и используем как
    // контекст. Если нет — считаем, что это старая 2-сегментная ссылка на
    // текущий курс (снимать нечего, ничего не меняется).
    if (parts[0] && MLP.courses.entry(parts[0])) {
      const courseId = parts[0];
      parts = parts.slice(1);
      if (courseId !== MLP.courses.current()) {
        // Данные другого курса ещё не загружены в память — простая и
        // надёжная перезагрузка страницы с уже выставленным курсом.
        MLP.courses.setCurrent(courseId);
        location.reload();
        return;
      }
    }

    if (!parts.length || parts[0] === 'catalog') { renderCatalog(); buildTree(); return; }

    if (parts[0] === 'schedule') {
      simplePage('Расписание', h => MLP.schedule.renderPage(h));
      buildTree();
      return;
    }

    if (parts[0] === 'record') {
      simplePage('Зачётка', h => MLP.record.renderPage(h));
      buildTree();
      return;
    }

    if (parts[0] === 'exam') {
      const mid = parts[1];
      let pack;
      try { pack = await MLP.registry.loadModule(mid); }
      catch (e) { showError(e); return; }
      if (!pack.exam) {
        showError(new Error('В модуле «' + pack.title + '» нет контрольной работы'));
        return;
      }
      stopTimer();
      App.current = { examOf: mid };
      const host = U.clear(U.$('#content'));
      MLP.renderer.renderExam(host, mid, pack);
      MLP.renderer.renderExamProgress(U.$('#progressPanel'), mid, pack);
      host.scrollTop = 0;
      MLP.state.toggleModule(mid, true);
      buildTree();
      return;
    }

    const [moduleId, lessonId] = parts;

    let pack;
    try {
      pack = await MLP.registry.loadModule(moduleId);
    } catch (e) { showError(e); return; }

    const found = MLP.registry.findLesson(moduleId, lessonId || MLP.registry.lessonIds(moduleId)[0]);
    if (!found) {
      showError(new Error('Урок "' + lessonId + '" не найден в модуле "' + moduleId + '"'));
      return;
    }

    stopTimer();

    const record = MLP.state.markOpened(moduleId, found.lesson.id);
    void record;

    const ctx = {
      moduleId,
      lessonId: found.lesson.id,
      pack: found.pack,
      section: found.section,
      lesson: found.lesson,
      onChange: null
    };

    ctx.onChange = () => {
      MLP.renderer.renderProgress(U.$('#progressPanel'), ctx);
      buildTree();
    };

    App.current = ctx;
    App.current.ctx = ctx;

    const content = U.clear(U.$('#content'));
    MLP.renderer.renderLesson(content, ctx);
    MLP.renderer.renderProgress(U.$('#progressPanel'), ctx);
    content.scrollTop = 0;

    MLP.state.toggleModule(moduleId, true);
    buildTree();
    startTimer();
  }

  function showError(e) {
    console.error(e);
    const host = U.clear(U.$('#content'));
    const page = U.el('div.page');
    page.appendChild(U.el('h1.page__title', { text: 'Не получилось' }));
    page.appendChild(U.el('div.callout.callout--warn',
      U.el('div.callout__label', { text: 'Ошибка' }),
      U.el('div.prose', { text: e.message })
    ));

    if (e.report) {
      const pre = U.el('pre', { text: MLP.validator.formatReport(e.report) });
      page.appendChild(U.el('div.listing',
        U.el('div.listing__bar', { text: 'отчёт валидатора' }), pre));
    }

    page.appendChild(U.el('div.row', { style: { marginTop: '18px' } },
      U.el('button.btn', { onclick: () => App.openCatalog() }, 'В каталог')));
    host.appendChild(page);
    U.clear(U.$('#progressPanel'));
  }

  /* ==========================================================================
     Настройки
     ========================================================================== */

  App.openSettings = function () {
    const s = MLP.state.settings();
    const body = U.el('div');

    const threshold = U.el('input', { type: 'text', value: String(s.quizThreshold) });
    body.appendChild(U.el('div.field',
      U.el('label', { text: 'Порог сдачи теста (верных ответов)' }),
      threshold,
      U.el('div.field__hint', { text: 'Если в тесте меньше вопросов, порог опускается до их числа.' })
    ));

    body.appendChild(U.el('h3', { text: 'Сократический наставник', style: { marginTop: '22px' } }));
    body.appendChild(U.el('p.field__hint', { text:
      'Локальная модель, которая наводящими вопросами доводит до понимания самостоятельно. ' +
      'Сетевой вызов ещё не написан — см. Tutor.ask() в js/tutor.js. Настройки уже сохраняются.' }));

    const endpoint = U.el('input', { type: 'text', value: s.tutorEndpoint || '' });
    body.appendChild(U.el('div.field',
      U.el('label', { text: 'Адрес OpenAI-совместимого API' }),
      endpoint,
      U.el('div.field__hint', { text: 'Ollama: http://localhost:11434/v1 · LM Studio: http://localhost:1234/v1' })
    ));

    const model = U.el('input', { type: 'text', value: s.tutorModel || '', placeholder: 'например qwen2.5:14b' });
    body.appendChild(U.el('div.field',
      U.el('label', { text: 'Имя модели' }), model
    ));

    const enabled = U.el('input', { type: 'checkbox' });
    enabled.checked = !!s.tutorEnabled;
    body.appendChild(U.el('label.opt', enabled, U.el('span', { text: 'Наставник включён' })));

    body.appendChild(U.el('div.row.row--end', { style: { marginTop: '20px' } },
      U.el('button.btn.btn--ghost', { onclick: () => U.closeModal() }, 'Отмена'),
      U.el('button.btn.btn--primary', {
        onclick: () => {
          const t = parseInt(threshold.value, 10);
          if (Number.isFinite(t) && t > 0) MLP.state.setSetting('quizThreshold', t);
          MLP.state.setSetting('tutorEndpoint', endpoint.value.trim());
          MLP.state.setSetting('tutorModel', model.value.trim());
          MLP.state.setSetting('tutorEnabled', enabled.checked);
          U.closeModal();
          U.toast('Настройки сохранены', 'ok');
          if (App.current) App.current.onChange();
        }
      }, 'Сохранить')
    ));

    U.modal('Настройки', body);
  };

  /* ==========================================================================
     Импорт модуля / прогресса
     ========================================================================== */

  async function handleModuleFile(file) {
    let text;
    try { text = await U.readFile(file); }
    catch (e) { U.toast('Не прочитал файл: ' + e.message, 'err'); return; }

    try {
      const { pack, report } = MLP.registry.importModule(text);
      buildTree();
      renderCatalog();
      U.toast('Модуль «' + pack.title + '» подключён' +
        (report.warnings.length ? ' (замечаний: ' + report.warnings.length + ')' : ''), 'ok', 5000);
      if (report.warnings.length) console.warn(MLP.validator.formatReport(report, pack.id));
    } catch (e) {
      const body = U.el('div');
      body.appendChild(U.el('p', { text: e.message }));
      if (e.report) {
        body.appendChild(U.el('div.listing',
          U.el('div.listing__bar', { text: 'отчёт валидатора' }),
          U.el('pre', { text: MLP.validator.formatReport(e.report) })));
      }
      body.appendChild(U.el('p.field__hint', { text: 'Формат пакета описан в MODULE_FORMAT.md, ' +
        'пустая заготовка — в data/modules/_template.json' }));
      U.modal('Модуль не подключён', body);
    }
  }

  async function handleProgressFile(file) {
    try {
      const text = await U.readFile(file);
      MLP.state.import(text);
      U.toast('Прогресс восстановлен', 'ok');
      buildTree();
      route();
    } catch (e) {
      U.toast('Не удалось: ' + e.message, 'err', 6000);
    }
  }

  /* ==========================================================================
     Запуск
     ========================================================================== */

  function wireUi() {
    U.$('#btnCatalog').addEventListener('click', () => App.openCatalog());
    U.$('#btnSchedule').addEventListener('click', () => { location.hash = coursePrefix() + 'schedule'; });
    U.$('#btnRecord').addEventListener('click', () => { location.hash = coursePrefix() + 'record'; });
    U.$('#btnSettings').addEventListener('click', () => App.openSettings());

    U.$('#btnImport').addEventListener('click', () => U.$('#fileImport').click());
    U.$('#fileImport').addEventListener('change', e => {
      const f = e.target.files[0];
      e.target.value = '';
      if (f) handleModuleFile(f);
    });

    U.$('#btnExport').addEventListener('click', () => {
      const stamp = new Date().toISOString().slice(0, 10);
      U.download('progress-' + stamp + '.json', MLP.state.export());
      U.toast('Файл прогресса сохранён', 'ok');
    });

    U.$('#btnImportProgress').addEventListener('click', () => U.$('#fileProgress').click());
    U.$('#fileProgress').addEventListener('change', e => {
      const f = e.target.files[0];
      e.target.value = '';
      if (f) handleProgressFile(f);
    });

    U.$('#btnReset').addEventListener('click', () => {
      const body = U.el('div');
      body.appendChild(U.el('p', { text:
        'Сбросится весь прогресс: пройденные уроки, результаты тестов, решённые задачи ' +
        'и написанный код. Подключённые модули останутся.' }));
      body.appendChild(U.el('p.field__hint', { text:
        'Перед сбросом имеет смысл нажать «Экспорт прогресса».' }));
      body.appendChild(U.el('div.row.row--end', { style: { marginTop: '18px' } },
        U.el('button.btn.btn--ghost', { onclick: () => U.closeModal() }, 'Отмена'),
        U.el('button.btn.btn--danger', {
          onclick: () => {
            MLP.state.reset();
            U.closeModal();
            U.toast('Прогресс сброшен');
            buildTree();
            route();
          }
        }, 'Сбросить всё')
      ));
      U.modal('Сбросить прогресс?', body);
    });

    // Переключатель структуры: учебный план или предметы
    U.$$('#viewSwitch .vbtn').forEach(btn => {
      btn.classList.toggle('vbtn--on', btn.dataset.view === MLP.state.view());
      btn.addEventListener('click', () => {
        U.$$('#viewSwitch .vbtn').forEach(b => b.classList.remove('vbtn--on'));
        btn.classList.add('vbtn--on');
        MLP.state.setView(btn.dataset.view);
        buildTree();
        if (!App.current) renderCatalog();
      });
    });

    // Поиск
    const search = U.$('#navSearch');
    search.addEventListener('input', U.debounce(() => {
      const q = search.value.trim();
      if (q.length < 2) buildTree(); else runSearch(q);
    }, 200));

    // Модалка
    U.$('#modal').addEventListener('click', e => {
      if (e.target.dataset.close) U.closeModal();
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') U.closeModal();
    });

    // Индикатор Python в шапке
    const dot = U.$('#pyStatus'), txt = U.$('#pyStatusText');
    MLP.python.onStatus((state, text) => {
      dot.className = 'pystatus pystatus--' + state;
      txt.textContent = text ||
        ({ idle: 'Python не загружен', loading: 'Загружаю Python…',
           ready: 'Python готов', error: 'Python: ошибка' })[state];
    });

    window.addEventListener('hashchange', route);
  }

  function wireCourseSwitch() {
    const sel = U.$('#courseSwitch');
    if (!sel || MLP.courses.list.length <= 1) return;

    sel.innerHTML = '';
    MLP.courses.list.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = c.title || c.id;
      sel.appendChild(opt);
    });
    sel.value = MLP.courses.current();
    sel.hidden = false;

    sel.addEventListener('change', () => {
      const id = sel.value;
      if (id === MLP.courses.current()) return;
      MLP.courses.setCurrent(id);
      location.hash = '#/' + encodeURIComponent(id) + '/catalog';
      location.reload();
    });
  }

  async function boot() {
    await MLP.courses.load();
    const courseEntry = MLP.courses.currentEntry();

    MLP.state.init(courseEntry && courseEntry.id);
    wireUi();

    U.$('#content').appendChild(U.el('div.page',
      U.el('h1.page__title', { text: 'Загружаю каталог…' }),
      U.el('div.bar', U.el('div.bar__fill', { style: { width: '35%' } }))
    ));

    try {
      await MLP.registry.loadRegistry(courseEntry);
    } catch (e) {
      showError(e);
      return;
    }

    // Учебный план — вторая структура над тем же каталогом. Если он не
    // загрузился, платформа продолжает работать в виде «Предметы».
    await MLP.curriculum.load(courseEntry);
    if (!MLP.curriculum.ready() && MLP.state.view() === 'plan') {
      MLP.state.setView('subject');
    }

    const v = MLP.registry.registry.platformVersion;
    if (v) U.$('#platformVersion').textContent = 'v' + v;

    wireCourseSwitch();
    buildTree();

    // Куда попасть при старте: где остановились, иначе в каталог.
    if (!location.hash || location.hash === '#') {
      const last = MLP.state.last();
      if (last && MLP.registry.entry(last.moduleId)) {
        location.hash = coursePrefix() + encodeURIComponent(last.moduleId) + '/' + encodeURIComponent(last.lessonId);
        return;                       // hashchange сам вызовет route()
      }
      location.hash = coursePrefix() + 'catalog';
      return;
    }
    route();
  }

  MLP.app = App;
  document.addEventListener('DOMContentLoaded', boot);
})(window.MLP);
