/* ============================================================================
   renderer.js — превращает JSON урока в страницу.

   Порядок секций фиксирован: теория → визуализация → практика → задачи →
   тест → конспект → источники. Секции, которых нет в JSON, просто
   не отрисовываются.
   ========================================================================== */

(function (MLP) {
  'use strict';

  const U = MLP.util;

  /* ==========================================================================
     Блоки теории
     ========================================================================== */

  const CALLOUT_LABEL = {
    definition: 'Определение',
    theorem: 'Теорема',
    note: 'Замечание',
    warn: 'Осторожно',
    robotics: 'Robotics Insight'
  };

  function theoryBlock(b) {
    switch (b.type) {

      case 'heading':
        return U.el('h3', { text: b.text });

      case 'text':
        return U.el('div.prose', { html: b.html || '' });

      case 'formula': {
        const node = U.el('div.formula', U.el('div', { html: '\\[' + b.tex + '\\]' }));
        if (b.caption) node.appendChild(U.el('div.formula__caption', { html: b.caption }));
        return node;
      }

      case 'definition':
      case 'theorem':
      case 'note':
      case 'warn':
      case 'robotics': {
        const node = U.el('div.callout.callout--' + b.type);
        node.appendChild(U.el('div.callout__label', { text: b.label || CALLOUT_LABEL[b.type] }));
        if (b.title) node.appendChild(U.el('div.callout__title', { html: b.title }));
        if (b.html)  node.appendChild(U.el('div.prose', { html: b.html }));
        if (b.tex)   node.appendChild(U.el('div.formula', { html: '\\[' + b.tex + '\\]' }));
        return node;
      }

      case 'listing': {
        const node = U.el('div.listing');
        node.appendChild(U.el('div.listing__bar', { text: b.caption || 'python' }));
        node.appendChild(U.el('pre', U.el('code', { html: U.highlightPython(b.source) })));
        return node;
      }

      case 'deep': {
        const node = U.el('details.deep');
        if (b.open) node.open = true;
        node.appendChild(U.el('summary',
          U.el('span', { text: b.title || 'Углублённо' }),
          U.el('span.deep__badge', { text: b.badge || 'доказательство' })
        ));
        const body = U.el('div.deep__body');
        (b.blocks || []).forEach(sub => body.appendChild(theoryBlock(sub)));
        node.appendChild(body);
        return node;
      }

      default:
        return U.el('div.prose.faint', { text: 'Неизвестный блок: ' + b.type });
    }
  }

  /* ==========================================================================
     Заголовок секции
     ========================================================================== */

  function sectionHead(kind, num, title, est) {
    return U.el('div.sec__head',
      U.el('div.sec__num', { text: String(num) }),
      U.el('h2.sec__title', { text: title }),
      est ? U.el('span.sec__est', { text: est }) : null
    );
  }

  function section(kind, num, title, est) {
    const s = U.el('div.sec.sec--' + kind);
    s.appendChild(sectionHead(kind, num, title, est));
    return s;
  }

  /* ==========================================================================
     Редактор кода + запуск
     ========================================================================== */

  function pyStatusLine() {
    return U.el('span.faint', { style: { fontSize: '11px' } });
  }

  /**
   * Один этап практики.
   * @param {string} stageId  'iDo' | 'weDo' | 'youDo'
   */
  function practiceStage(stageId, stage, ctx) {
    const kindClass = { iDo: 'i', weDo: 'we', youDo: 'you' }[stageId];
    const badge     = { iDo: 'I DO', weDo: 'WE DO', youDo: 'YOU DO' }[stageId];

    const wrap = U.el('div.stage.stage--' + kindClass);
    wrap.appendChild(U.el('div.stage__head',
      U.el('span.stage__badge', { text: badge }),
      U.el('span.stage__title', { text: stage.title || badge })
    ));

    const body = U.el('div.stage__body');
    wrap.appendChild(body);

    if (stage.explain) body.appendChild(U.el('div.prose', { html: stage.explain }));
    if (stage.task)    body.appendChild(U.el('div.callout.callout--note',
      U.el('div.callout__label', { text: 'Задание' }),
      U.el('div.prose', { html: stage.task })
    ));

    const initial = MLP.state.getCode(ctx.moduleId, ctx.lessonId, stageId);
    const starter = initial !== undefined ? initial
                  : (stage.source !== undefined ? stage.source : (stage.starter || ''));

    const ta = U.el('textarea', {
      spellcheck: 'false',
      autocapitalize: 'off',
      autocomplete: 'off',
      rows: Math.max(5, String(starter).split('\n').length + 1)
    });
    ta.value = starter;
    U.tabInTextarea(ta);

    const saveCode = U.debounce(() => {
      MLP.state.saveCode(ctx.moduleId, ctx.lessonId, stageId, ta.value);
    }, 500);
    ta.addEventListener('input', saveCode);

    const packages = stage.packages || [];
    const status = pyStatusLine();

    const editor = U.el('div.editor',
      U.el('div.editor__bar',
        U.el('span', { text: 'python' }),
        packages.length ? U.el('span', { text: '· ' + packages.join(', ') }) : null,
        U.el('span.spacer'),
        status
      ),
      ta
    );
    body.appendChild(editor);

    const out = U.el('div.out', { hidden: true },
      U.el('div.out__bar', { text: 'вывод' }),
      U.el('pre')
    );
    const outPre = out.querySelector('pre');

    const verdict = U.el('div.verdict', { hidden: true });

    /* --- кнопки --- */

    const btnRun = U.el('button.btn.btn--primary', { text: 'Запустить' });
    const btnReset = U.el('button.btn.btn--ghost.btn--sm', { text: 'Вернуть исходный' });
    const controls = U.el('div.row', btnRun);

    let btnCheck = null, btnSolution = null;

    if (stageId === 'youDo') {
      btnCheck = U.el('button.btn.btn--accent', { text: 'Проверить решение' });
      controls.appendChild(btnCheck);
      if (stage.solution) {
        btnSolution = U.el('button.btn.btn--ghost.btn--sm', { text: 'Показать эталон' });
        controls.appendChild(btnSolution);
      }
    }
    controls.appendChild(btnReset);

    // Тяжёлые пакеты — только по осознанной кнопке.
    if (MLP.python.isHeavy(packages)) {
      const mb = MLP.python.weightMb(packages);
      const warn = U.el('div.callout.callout--warn',
        U.el('div.callout__label', { text: 'Загрузка' }),
        U.el('div.prose', {
          html: 'Этому блоку нужны <code>' + packages.join('</code>, <code>') + '</code>. ' +
                'Браузер скачает примерно <b>' + mb + ' МБ</b> — один раз, дальше из кэша. ' +
                'Запуск начнёт загрузку.'
        })
      );
      body.appendChild(warn);
    }

    body.appendChild(controls);
    body.appendChild(out);
    body.appendChild(verdict);

    function busy(on, label) {
      btnRun.disabled = on;
      if (btnCheck) btnCheck.disabled = on;
      btnRun.textContent = on ? (label || 'Выполняю…') : 'Запустить';
    }

    function showOut(text, isErr) {
      out.hidden = false;
      out.classList.toggle('out--err', !!isErr);
      out.classList.toggle('out--ok', !isErr);
      outPre.textContent = text && text.trim() ? text : '(без вывода)';
    }

    btnRun.addEventListener('click', async () => {
      busy(true);
      verdict.hidden = true;
      status.textContent = '';
      try {
        const res = await MLP.python.run(ta.value, {
          packages,
          namespace: ctx.moduleId + '/' + ctx.lessonId + '/' + stageId,
          onProgress: m => { status.textContent = String(m).slice(0, 60); }
        });
        showOut(res.ok ? res.out : (res.out + (res.out ? '\n' : '') + res.error), !res.ok);
      } catch (e) {
        showOut(e.message, true);
      } finally {
        busy(false);
        status.textContent = '';
      }
    });

    btnReset.addEventListener('click', () => {
      ta.value = stage.source !== undefined ? stage.source : (stage.starter || '');
      ta.dispatchEvent(new Event('input'));
      MLP.python.resetNamespace(ctx.moduleId + '/' + ctx.lessonId + '/' + stageId);
      out.hidden = true;
      verdict.hidden = true;
    });

    if (btnSolution) {
      btnSolution.addEventListener('click', () => {
        const body2 = U.el('div');
        body2.appendChild(U.el('p.faint', { text:
          'Сравни со своим решением. Совпадать дословно не обязано — важен результат.' }));
        body2.appendChild(U.el('div.listing',
          U.el('div.listing__bar', { text: 'эталон' }),
          U.el('pre', U.el('code', { html: U.highlightPython(stage.solution) }))
        ));
        U.modal('Эталонное решение', body2);
      });
    }

    if (btnCheck) {
      btnCheck.addEventListener('click', async () => {
        busy(true, 'Проверяю…');
        verdict.hidden = true;
        try {
          const res = await MLP.python.check(ta.value, stage.tests, {
            packages,
            namespace: ctx.moduleId + '/' + ctx.lessonId + '/youDo-check',
            onProgress: m => { status.textContent = String(m).slice(0, 60); }
          });

          showOut(res.ok ? res.out : (res.out + (res.out ? '\n' : '') + res.error), !res.ok);

          verdict.hidden = false;
          verdict.className = 'verdict verdict--' + (res.passed ? 'ok' : 'fail');
          U.clear(verdict);

          if (!res.ok) {
            verdict.appendChild(U.el('span.verdict__icon', { text: '✗' }));
            verdict.appendChild(U.el('span', { text: 'Код упал с ошибкой — до проверки дело не дошло. Смотри вывод выше.' }));
          } else if (res.passed) {
            verdict.appendChild(U.el('span.verdict__icon', { text: '✓' }));
            verdict.appendChild(U.el('span', { text: 'Проверка пройдена. Задание засчитано.' }));
            MLP.state.setYouDoPassed(ctx.moduleId, ctx.lessonId, true);
            if (ctx.onChange) ctx.onChange();
          } else {
            verdict.appendChild(U.el('span.verdict__icon', { text: '✗' }));
            verdict.appendChild(U.el('span', { html: U.esc(res.failure || 'Проверка не пройдена.') }));
          }
        } catch (e) {
          showOut(e.message, true);
        } finally {
          busy(false);
          status.textContent = '';
        }
      });
    }

    return wrap;
  }

  /**
   * Этап «на своей машине».
   *
   * git, виртуальные окружения, запуск процессов — всего этого в браузере нет
   * и не будет. Делать вид, что мы их проверяем, нечестно: такой этап даёт
   * точные шаги, показывает ожидаемый результат и принимает отметку ученика.
   */
  function localStage(stage, ctx) {
    const record = MLP.state.lesson(ctx.moduleId, ctx.lessonId);

    const wrap = U.el('div.stage.stage--local');
    wrap.appendChild(U.el('div.stage__head',
      U.el('span.stage__badge', { text: 'НА СВОЕЙ МАШИНЕ' }),
      U.el('span.stage__title', { text: stage.title || 'Задание на своей машине' })
    ));

    const body = U.el('div.stage__body');
    wrap.appendChild(body);

    body.appendChild(U.el('div.callout.callout--warn',
      U.el('div.callout__label', { text: 'Почему не в песочнице' }),
      U.el('div.prose', {
        html: stage.why ||
          'Этот инструмент нельзя запустить в браузере: песочница выполняет только ' +
          'Python и не умеет вызывать внешние программы. Открывай настоящий терминал ' +
          'на своей машине — проверить результат придётся самому.'
      })
    ));

    if (stage.task) body.appendChild(U.el('div.prose', { html: stage.task }));

    if (stage.steps && stage.steps.length) {
      body.appendChild(U.el('div.localtask__label', { text: 'Что сделать' }));
      body.appendChild(U.el('ol.localtask__steps',
        stage.steps.map(s => U.el('li.prose', { html: s }))));
    }

    if (stage.expect) {
      body.appendChild(U.el('div.localtask__label', { text: 'Что должно получиться' }));
      body.appendChild(U.el('div.listing',
        U.el('div.listing__bar', { text: stage.expectCaption || 'терминал' }),
        U.el('pre', { text: stage.expect })));
    }

    const verdict = U.el('div.verdict', { hidden: !record.localDone });
    function paint() {
      const done = MLP.state.lesson(ctx.moduleId, ctx.lessonId).localDone;
      verdict.hidden = false;
      U.clear(verdict);
      verdict.className = 'verdict verdict--' + (done ? 'ok' : 'fail');
      verdict.appendChild(U.el('span.verdict__icon', { text: done ? '✓' : '○' }));
      verdict.appendChild(U.el('span', {
        text: done
          ? 'Отмечено как выполненное. Проверить это платформа не может — доверие на тебе.'
          : 'Пока не отмечено.'
      }));
    }

    body.appendChild(U.el('div.row',
      U.el('span.faint', { style: { fontSize: '12px' }, text: 'Честная отметка:' }),
      U.el('button.btn.btn--sm.btn--accent', {
        onclick: () => {
          MLP.state.setLocalDone(ctx.moduleId, ctx.lessonId, true);
          paint();
          if (ctx.onChange) ctx.onChange();
        }
      }, 'Сделал, результат совпал'),
      U.el('button.btn.btn--sm.btn--ghost', {
        onclick: () => {
          MLP.state.setLocalDone(ctx.moduleId, ctx.lessonId, false);
          paint();
          if (ctx.onChange) ctx.onChange();
        }
      }, 'Ещё не делал')
    ));

    body.appendChild(verdict);
    if (record.localDone) paint();
    return wrap;
  }

  /* ==========================================================================
     Урок целиком
     ========================================================================== */

  function renderLesson(host, ctx) {
    const { pack, section: sect, lesson, moduleId } = ctx;
    const record = MLP.state.lesson(moduleId, lesson.id);

    const page = U.el('div.page');
    host.appendChild(page);

    /* --- шапка --- */

    page.appendChild(U.el('div.crumbs',
      U.el('span', { text: MLP.registry.branchTitle(pack.branch) }),
      U.el('span', { text: pack.title }),
      U.el('span', { text: sect.title })
    ));

    page.appendChild(U.el('h1.page__title', { text: lesson.title }));

    const meta = U.el('div.page__meta');
    if (lesson.durationMin) meta.appendChild(U.el('span', { text: '≈ ' + lesson.durationMin + ' мин материала' }));
    meta.appendChild(U.el('span.tag.tag--' + (pack.track === 'full' ? 'full' : 'base'),
      { text: pack.track === 'full' ? 'полный курс' : 'база' }));
    if (lesson.level === 'deep') meta.appendChild(U.el('span.tag.tag--deep', { text: 'углублённый' }));
    if (lesson.refs && lesson.refs.length) {
      meta.appendChild(U.el('span', { text: lesson.refs.map(r => r.source + (r.locator ? ' ' + r.locator : '')).join(' · ') }));
    }
    page.appendChild(meta);

    /* --- цели --- */

    if (lesson.objectives && lesson.objectives.length) {
      const goals = U.el('div.callout.callout--note',
        U.el('div.callout__label', { text: 'Чему научишься' }),
        U.el('ul.prose', lesson.objectives.map(o => U.el('li', { html: o })))
      );
      page.appendChild(goals);
    }

    let n = 0;

    /* --- теория --- */

    if (lesson.theory && lesson.theory.length) {
      const s = section('theory', ++n, 'Теория', lesson.pacing && lesson.pacing.theory);
      lesson.theory.forEach(b => s.appendChild(theoryBlock(b)));
      page.appendChild(s);
    }

    /* --- визуализация --- */

    if (lesson.visual) {
      const s = section('visual', ++n, lesson.visual.title || 'Визуализация',
                        lesson.pacing && lesson.pacing.visual);
      if (lesson.visual.description) {
        s.appendChild(U.el('div.prose', { html: lesson.visual.description }));
      }
      page.appendChild(s);
      MLP.plots.render(s, lesson.visual).catch(e => {
        console.error(e);
        s.appendChild(U.el('div.prose.faint', { text: 'График не построился: ' + e.message }));
      });
    }

    /* --- практика --- */

    if (lesson.practice) {
      const s = section('code', ++n, 'Практика', lesson.pacing && lesson.pacing.code);
      if (lesson.practice.intro) s.appendChild(U.el('div.prose', { html: lesson.practice.intro }));
      ['iDo', 'weDo', 'youDo'].forEach(id => {
        if (lesson.practice[id]) s.appendChild(practiceStage(id, lesson.practice[id], ctx));
      });
      if (lesson.practice.local) s.appendChild(localStage(lesson.practice.local, ctx));
      page.appendChild(s);
    }

    /* --- задачи --- */

    if (lesson.problems && lesson.problems.length) {
      const s = section('problems', ++n, 'Задачи: посчитай руками',
                        lesson.pacing && lesson.pacing.problems);
      s.appendChild(U.el('div.prose', {
        html: 'Считай на бумаге, ответ вводи числом. Понимает запятую, дроби вида ' +
              '<code>3/4</code> и корни вида <code>sqrt(2)</code>.'
      }));
      page.appendChild(s);
      MLP.problems.render(s, lesson.problems, {
        moduleId, lessonId: lesson.id, record, onChange: ctx.onChange
      });
    }

    /* --- тест --- */

    if (lesson.quiz && lesson.quiz.length) {
      const s = section('quiz', ++n, 'Контрольный тест', lesson.pacing && lesson.pacing.quiz);
      const need = Math.min(MLP.state.settings().quizThreshold, lesson.quiz.length);
      s.appendChild(U.el('div.prose', {
        html: 'Порог сдачи — <b>' + need + ' из ' + lesson.quiz.length + '</b>. ' +
              'Пересдавать можно сколько угодно, засчитывается лучший результат.'
      }));
      page.appendChild(s);
      MLP.quiz.render(s, lesson.quiz, {
        moduleId, lessonId: lesson.id, record, onChange: ctx.onChange
      });
    }

    /* --- конспект --- */

    if (lesson.summary) {
      const s = section('summary', ++n, 'Конспект', null);
      const box = U.el('div.recap');
      if (lesson.summary.points && lesson.summary.points.length) {
        box.appendChild(U.el('ul.prose', lesson.summary.points.map(p => U.el('li', { html: p }))));
      }
      if (lesson.summary.cards && lesson.summary.cards.length) {
        box.appendChild(U.el('div.cards', lesson.summary.cards.map(c =>
          U.el('div.card',
            U.el('div.card__tex', { html: '\\[' + c.tex + '\\]' }),
            c.meaning ? U.el('div.card__mean', { html: c.meaning }) : null,
            c.ref ? U.el('span.card__ref', { text: c.ref }) : null
          )
        )));
      }
      s.appendChild(box);
      page.appendChild(s);
    }

    /* --- домашнее задание --- */

    if (lesson.homework && lesson.homework.tasks && lesson.homework.tasks.length) {
      const hw = lesson.homework;
      const s = section('hw', ++n, hw.title || 'Домашнее задание',
                        hw.deadlineDays ? 'к следующему занятию' : null);

      s.appendChild(U.el('div.prose', {
        html: hw.intro ||
          '<p>Работа после урока. Проверяется сразу, решение открыто — ' +
          'смысл не в оценке, а в том, чтобы материал улёгся.</p>'
      }));

      const scoreLine = U.el('div.hw__score');
      s.appendChild(scoreLine);
      page.appendChild(s);

      const nsPrefix = moduleId + '/' + lesson.id + '/hw';

      function paintHwScore(sc) {
        const done = sc.score >= sc.total && sc.total > 0;
        U.clear(scoreLine);
        scoreLine.className = 'hw__score' + (done ? ' hw__score--done' : '');
        scoreLine.appendChild(U.el('span', { text: 'Сдано: ' + sc.score + ' из ' + sc.total +
          ' ' + U.plural(sc.total, 'балла', 'баллов', 'баллов') }));
        if (done) scoreLine.appendChild(U.el('span', { text: '· зачтено полностью' }));
      }

      const hwCtx = {
        mode: 'hw',
        nsPrefix,
        revealed: () => true,
        saved: id => record.hw.tasks[id] || null,
        savedCode: id => record.code['hw:' + id],
        saveCode: (id, src) => MLP.state.saveCode(moduleId, lesson.id, 'hw:' + id, src),
        onAnswer: (id, value, correct) => {
          MLP.state.setHwTask(moduleId, lesson.id, id, value, correct);
        },
        onScore: sc => {
          MLP.state.refreshHw(moduleId, lesson.id, sc.score, sc.total);
          paintHwScore(sc);
          if (ctx.onChange) ctx.onChange();
        }
      };

      MLP.assignments.render(s, hw.tasks, hwCtx);
      paintHwScore(MLP.assignments.scoreOf(hw.tasks, hwCtx));
    }

    /* --- контрольная по модулю --- */

    if (pack.exam && MLP.registry.neighbour(moduleId, lesson.id, +1) === null) {
      const ex = MLP.state.peekExam(moduleId);
      page.appendChild(U.el('div.callout.callout--definition', { style: { marginTop: '30px' } },
        U.el('div.callout__label', { text: 'Модуль пройден до конца' }),
        U.el('div.prose', {
          html: 'Это последний урок модуля. Дальше — <b>' + U.esc(pack.exam.title || 'контрольная работа') +
                '</b>: общие задачи по всему материалу.' +
                (ex && ex.passed ? ' Уже сдана: <b>' + ex.best + '/' + ex.total + '</b>.' : '')
        }),
        U.el('div.row', { style: { marginTop: '10px' } },
          U.el('button.btn.btn--accent', {
            onclick: () => { location.hash = '#/exam/' + encodeURIComponent(moduleId); }
          }, ex && ex.attempts ? 'Открыть контрольную' : 'Приступить к контрольной'))
      ));
    }

    /* --- источники --- */

    const srcList = (lesson.refs || []).concat(lesson.materials || []);
    if (srcList.length || (pack.sources && pack.sources.length)) {
      const s = section('summary', ++n, 'Учебники и материалы', null);
      const ul = U.el('ul.srcs');

      (lesson.refs || []).forEach(r => {
        ul.appendChild(U.el('li',
          U.el('span.srcs__role', { text: r.role || 'теория' }),
          U.el('span.srcs__body',
            U.el('span.srcs__title', { text: r.source }),
            r.locator ? U.el('span', ' — ', U.el('span.srcs__loc', { text: r.locator })) : null,
            r.note ? U.el('div.srcs__note', { html: r.note }) : null
          )
        ));
      });

      (lesson.materials || []).forEach(m => {
        ul.appendChild(U.el('li',
          U.el('span.srcs__role', { text: m.type || 'материал' }),
          U.el('span.srcs__body',
            m.url
              ? U.el('a.srcs__title', { href: m.url, target: '_blank', rel: 'noopener' }, m.title)
              : U.el('span.srcs__title', { text: m.title }),
            m.locator ? U.el('span', ' — ', U.el('span.srcs__loc', { text: m.locator })) : null,
            m.note ? U.el('div.srcs__note', { html: m.note }) : null
          )
        ));
      });

      s.appendChild(ul);
      page.appendChild(s);
    }

    /* --- навигация --- */

    const prev = MLP.registry.neighbour(moduleId, lesson.id, -1);
    const next = MLP.registry.neighbour(moduleId, lesson.id, +1);
    const nav = U.el('div.row', { style: { marginTop: '34px', justifyContent: 'space-between' } },
      prev ? U.el('button.btn.btn--ghost', {
        onclick: () => MLP.app.openLesson(moduleId, prev)
      }, '← Предыдущий урок') : U.el('span'),
      next ? U.el('button.btn.btn--primary', {
        onclick: () => MLP.app.openLesson(moduleId, next)
      }, 'Следующий урок →') : U.el('span.faint', { text: 'Это последний урок модуля' })
    );
    page.appendChild(nav);

    U.typeset(page);
    return page;
  }

  /* ==========================================================================
     Правая колонка — прогресс урока
     ========================================================================== */

  function renderProgress(host, ctx) {
    const { lesson, moduleId, pack } = ctx;
    const record = MLP.state.lesson(moduleId, lesson.id);
    U.clear(host);

    /* --- чек-лист --- */

    const hasYouDo = !!(lesson.practice && lesson.practice.youDo);
    const probScore = MLP.problems.score(lesson.problems, record);
    const quizNeed = lesson.quiz ? Math.min(MLP.state.settings().quizThreshold, lesson.quiz.length) : 0;

    const items = [];

    items.push({
      done: !!record.firstOpenedAt,
      text: 'Урок открыт',
      meta: record.firstOpenedAt ? new Date(record.firstOpenedAt).toLocaleDateString('ru-RU') : null,
      auto: true
    });

    if (hasYouDo) {
      items.push({
        done: record.youDoPassed,
        text: 'Блок You Do пройден',
        meta: record.youDoPassed ? 'ассерты зелёные' : 'проверка не пройдена',
        auto: true
      });
    }

    if (lesson.practice && lesson.practice.local) {
      items.push({
        done: record.localDone,
        text: 'Задание на своей машине',
        meta: record.localDone ? 'отмечено вручную' : 'не отмечено',
        auto: true
      });
    }

    if (probScore.total) {
      items.push({
        done: probScore.done === probScore.total,
        text: 'Задачи решены',
        meta: probScore.done + ' из ' + probScore.total,
        auto: true
      });
    }

    if (lesson.quiz && lesson.quiz.length) {
      items.push({
        done: record.quiz.passed,
        text: 'Тест сдан',
        meta: record.quiz.attempts
          ? 'лучший ' + record.quiz.best + '/' + lesson.quiz.length + ', порог ' + quizNeed
          : 'не пройден',
        auto: true
      });
    }

    const hwTasks = lesson.homework && lesson.homework.tasks ? lesson.homework.tasks : null;
    if (hwTasks && hwTasks.length) {
      const hwTotal = hwTasks.reduce((s, t) => s + (t.points || 1), 0);
      items.push({
        done: record.hw.total > 0 && record.hw.score >= record.hw.total,
        text: 'Домашнее задание',
        meta: (record.hw.score || 0) + ' из ' + hwTotal + ' баллов',
        auto: true
      });
    }

    const block = U.el('div.pg__block');
    block.appendChild(U.el('h4.pg__title', { text: 'Чек-лист урока' }));

    const doneCount = items.filter(i => i.done).length + (record.confirmed ? 1 : 0);
    const totalCount = items.length + 1;
    const pct = Math.round(100 * doneCount / totalCount);

    block.appendChild(U.el('div.pg__bar', U.el('div.pg__fill', { style: { width: pct + '%' } })));
    block.appendChild(U.el('div.pg__pct', { text: pct + '% · ' + doneCount + ' из ' + totalCount }));
    block.appendChild(U.el('div', { style: { marginTop: '12px' } },
      items.map(i => U.el('div.check.check--auto' + (i.done ? '.check--done' : ''),
        U.el('div.check__box', { text: '✓' }),
        U.el('div',
          U.el('span', { text: i.text }),
          i.meta ? U.el('span.check__meta', { text: i.meta }) : null
        )
      ))
    ));

    // Ручное подтверждение — последний пункт.
    const confirm = U.el('div.check' + (record.confirmed ? '.check--done' : ''),
      U.el('div.check__box', { text: '✓' }),
      U.el('div',
        U.el('span', { text: 'Я усвоил материал' }),
        U.el('span.check__meta', { text: record.confirmed ? 'подтверждено' : 'подтверди вручную' })
      )
    );
    confirm.addEventListener('click', () => {
      MLP.state.setConfirmed(moduleId, lesson.id, !record.confirmed);
      if (ctx.onChange) ctx.onChange();
    });
    block.appendChild(confirm);

    const done = MLP.state.isDone(moduleId, lesson.id);
    block.appendChild(U.el('div', { style: { marginTop: '12px' } },
      U.el('div', { style: {
        fontSize: '12px',
        color: done ? 'var(--green)' : 'var(--fg-faint)',
        fontFamily: 'var(--font-mono)'
      }, text: done ? '● Урок пройден' : '○ Урок не засчитан' }),
      !done && lesson.quiz && !record.quiz.passed
        ? U.el('div.check__meta', { text: 'нужно сдать тест' }) : null,
      !done && record.quiz.passed && !record.confirmed
        ? U.el('div.check__meta', { text: 'осталось подтвердить понимание' }) : null
    ));

    host.appendChild(block);

    /* --- время --- */

    const timeBlock = U.el('div.pg__block');
    timeBlock.appendChild(U.el('h4.pg__title', { text: 'Время в уроке' }));
    const timerEl = U.el('div.timer', { text: U.mmss(record.timeSpent || 0) });
    timeBlock.appendChild(timerEl);
    timeBlock.appendChild(U.el('div.timer__hint', {
      text: 'секундомер, ничего не блокирует'
    }));

    if (lesson.pacing) {
      const pace = U.el('div.pace');
      pace.appendChild(U.el('div.pg__title', { text: 'Ориентир по объёму', style: { marginTop: '14px' } }));
      const names = { theory: 'Теория', visual: 'Визуализация', code: 'Практика', problems: 'Задачи', quiz: 'Тест' };
      Object.keys(names).forEach(k => {
        if (!lesson.pacing[k]) return;
        pace.appendChild(U.el('div.pace__row',
          U.el('span', { text: names[k] }),
          U.el('b', { text: lesson.pacing[k] })
        ));
      });
      timeBlock.appendChild(pace);
    }

    host.appendChild(timeBlock);
    ctx.timerEl = timerEl;

    /* --- модуль --- */

    const ids = MLP.registry.lessonIds(moduleId);
    const st = MLP.state.moduleStats(moduleId, ids);
    const modBlock = U.el('div.pg__block');
    modBlock.appendChild(U.el('h4.pg__title', { text: 'Модуль: ' + pack.title }));
    modBlock.appendChild(U.el('div.pg__bar',
      U.el('div.pg__fill', { style: { width: (st.total ? Math.round(100 * st.done / st.total) : 0) + '%' } })));
    modBlock.appendChild(U.el('div.pg__pct', {
      text: st.done + ' из ' + st.total + ' ' + U.plural(st.total, 'урока', 'уроков', 'уроков') + ' пройдено'
    }));
    const exam = MLP.state.peekExam(moduleId);
    if (pack.exam) {
      modBlock.appendChild(U.el('div.check.check--auto' + (exam && exam.passed ? '.check--done' : ''),
        { style: { marginTop: '8px' } },
        U.el('div.check__box', { text: '✓' }),
        U.el('div',
          U.el('span', { text: 'Контрольная по модулю' }),
          U.el('span.check__meta', {
            text: exam && exam.attempts
              ? 'лучший ' + exam.best + '/' + exam.total + ', попыток ' + exam.attempts
              : 'не сдавалась'
          })
        )
      ));
      modBlock.appendChild(U.el('button.btn.btn--ghost.btn--sm.btn--block', {
        style: { marginTop: '8px' },
        onclick: () => { location.hash = '#/exam/' + encodeURIComponent(moduleId); }
      }, 'К контрольной'));
    }

    host.appendChild(modBlock);

    /* --- расписание --- */

    const schBlock = U.el('div.pg__block');
    schBlock.appendChild(U.el('h4.pg__title', { text: 'Дневная норма' }));
    MLP.schedule.renderStrip(schBlock);
    host.appendChild(schBlock);

    /* --- наставник --- */

    const tutorBlock = U.el('div.pg__block');
    tutorBlock.appendChild(U.el('h4.pg__title', { text: 'Разобраться самому' }));
    MLP.tutor.renderPanel(tutorBlock, lesson, pack);
    host.appendChild(tutorBlock);
  }

  /* ==========================================================================
     Контрольная работа по модулю
     ========================================================================== */

  function renderExam(host, moduleId, pack) {
    const exam = pack.exam;
    const rec = MLP.state.lesson ? MLP.state.exam(moduleId) : null;
    const settings = MLP.state.settings();

    const page = U.el('div.page');
    host.appendChild(page);

    page.appendChild(U.el('div.crumbs',
      U.el('span', { text: MLP.registry.branchTitle(pack.branch) }),
      U.el('span', { text: pack.title })
    ));
    page.appendChild(U.el('h1.page__title', { text: exam.title || 'Контрольная работа по модулю' }));

    const total = exam.tasks.reduce((s, t) => s + (t.points || 1), 0);
    const need = Math.ceil(total * (exam.passRatio || settings.examPassRatio));

    const meta = U.el('div.page__meta',
      U.el('span', { text: exam.tasks.length + ' ' + U.plural(exam.tasks.length, 'задание', 'задания', 'заданий') }),
      U.el('span', { text: total + ' ' + U.plural(total, 'балл', 'балла', 'баллов') + ' максимум' }),
      U.el('span', { text: 'порог зачёта — ' + need }),
      rec.attempts ? U.el('span', { text: 'попыток: ' + rec.attempts + ', лучший ' + rec.best + '/' + rec.total }) : null
    );
    page.appendChild(meta);

    page.appendChild(U.el('div.callout.callout--' + (rec.passed ? 'definition' : 'warn'),
      U.el('div.callout__label', { text: rec.passed ? 'Зачтено' : 'Как проходит контрольная' }),
      U.el('div.prose', {
        html: rec.passed
          ? 'Контрольная сдана: <b>' + rec.best + ' из ' + rec.total + '</b>. ' +
            'Пересдать можно в любой момент, лучший результат сохранится.'
          : (exam.intro ||
            'Задания фиксируются молча: до сдачи работы платформа не говорит, верно ли. ' +
            'Решения и разбор открываются только после нажатия «Сдать работу». ' +
            'Пересдач сколько угодно — засчитывается лучший результат.')
      })
    ));

    const listHost = U.el('div');
    page.appendChild(listHost);

    const scoreLine = U.el('div.quiz__score');
    const btnSubmit = U.el('button.btn.btn--primary', { text: 'Сдать работу' });
    const btnRetry = U.el('button.btn', { text: 'Пересдать', hidden: !rec.revealed });
    const foot = U.el('div.quiz__foot', { style: { marginTop: '18px', borderRadius: 'var(--radius)' } },
      scoreLine, btnRetry, btnSubmit);

    const ctx = {
      mode: 'exam',
      nsPrefix: moduleId + '/exam',
      revealed: () => MLP.state.exam(moduleId).revealed,
      saved: id => MLP.state.exam(moduleId).tasks[id] || null,
      savedCode: id => MLP.state.getCode(moduleId, '__exam__', id),
      saveCode: (id, src) => MLP.state.saveCode(moduleId, '__exam__', id, src),
      onAnswer: (id, value, correct) => MLP.state.setExamTask(moduleId, id, value, correct),
      onScore: sc => paintFoot(sc)
    };

    const rendered = MLP.assignments.render(listHost, exam.tasks, ctx);

    function paintFoot(sc) {
      const e = MLP.state.exam(moduleId);
      const answered = exam.tasks.filter(t => ctx.saved(t.id)).length;
      U.clear(scoreLine);
      if (e.revealed) {
        const passed = sc.score >= need;
        scoreLine.className = 'quiz__score quiz__score--' + (passed ? 'ok' : 'fail');
        scoreLine.textContent = sc.score + ' из ' + sc.total + ' — ' +
          (passed ? 'зачёт' : 'не хватает ' + (need - sc.score) + ' до порога ' + need);
      } else {
        scoreLine.className = 'quiz__score';
        scoreLine.textContent = 'отвечено ' + answered + ' из ' + exam.tasks.length;
      }
      btnSubmit.disabled = e.revealed || answered < exam.tasks.length;
      btnSubmit.hidden = e.revealed;
      btnRetry.hidden = !e.revealed;
    }

    btnSubmit.addEventListener('click', () => {
      const sc = MLP.assignments.scoreOf(exam.tasks, ctx);
      const res = MLP.state.submitExam(moduleId, sc.score, sc.total);
      rendered.repaint();
      paintFoot(sc);
      U.typeset(page);
      U.toast(res.passed
        ? 'Контрольная сдана: ' + res.score + ' из ' + res.total
        : 'Не сдано: ' + res.score + ' из ' + res.total + '. Разбор открыт ниже.',
        res.passed ? 'ok' : 'warn', 6000);
      foot.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });

    btnRetry.addEventListener('click', () => {
      MLP.state.resetExam(moduleId);
      location.reload();
    });

    page.appendChild(foot);

    page.appendChild(U.el('div.row', { style: { marginTop: '26px' } },
      U.el('button.btn.btn--ghost', {
        onclick: () => MLP.app.openModule(moduleId)
      }, '← К урокам модуля')
    ));

    paintFoot(MLP.assignments.scoreOf(exam.tasks, ctx));
    U.typeset(page);
    return page;
  }

  /** Правая колонка на странице контрольной. */
  function renderExamProgress(host, moduleId, pack) {
    U.clear(host);
    const rec = MLP.state.exam(moduleId);
    const ids = MLP.registry.lessonIds(moduleId);
    const st = MLP.state.moduleStats(moduleId, ids);

    const block = U.el('div.pg__block');
    block.appendChild(U.el('h4.pg__title', { text: 'Готовность к контрольной' }));
    block.appendChild(U.el('div.pg__bar',
      U.el('div.pg__fill', { style: { width: (st.total ? Math.round(100 * st.done / st.total) : 0) + '%' } })));
    block.appendChild(U.el('div.pg__pct', { text: st.done + ' из ' + st.total + ' уроков пройдено' }));

    if (st.done < st.total) {
      block.appendChild(U.el('div.callout.callout--warn', { style: { marginTop: '12px' } },
        U.el('div.prose', { style: { fontSize: '12.5px' },
          text: 'Не все уроки пройдены. Сдавать никто не мешает, но контрольная охватывает весь модуль.' })));
    }
    host.appendChild(block);

    const b2 = U.el('div.pg__block');
    b2.appendChild(U.el('h4.pg__title', { text: 'Попытки' }));
    b2.appendChild(U.el('div.pace',
      U.el('div.pace__row', U.el('span', { text: 'Всего' }), U.el('b', { text: String(rec.attempts) })),
      U.el('div.pace__row', U.el('span', { text: 'Лучший балл' }),
        U.el('b', { text: rec.total ? rec.best + '/' + rec.total : '—' })),
      U.el('div.pace__row', U.el('span', { text: 'Статус' }),
        U.el('b', { text: rec.passed ? 'зачёт' : 'не сдано',
          style: { color: rec.passed ? 'var(--green)' : 'var(--fg-muted)' } }))
    ));
    host.appendChild(b2);

    const b3 = U.el('div.pg__block');
    b3.appendChild(U.el('h4.pg__title', { text: 'Учебники модуля' }));
    const ul = U.el('ul.srcs');
    (pack.sources || []).forEach(s => ul.appendChild(U.el('li',
      U.el('span.srcs__body',
        U.el('span.srcs__title', { text: (s.author ? s.author + ' ' : '') + s.title }),
        s.note ? U.el('div.srcs__note', { text: s.note }) : null))));
    b3.appendChild(ul);
    host.appendChild(b3);
  }

  MLP.renderer = { renderLesson, renderProgress, renderExam, renderExamProgress, theoryBlock };
})(window.MLP);
