/* ============================================================================
   validator.js — проверка пакета учебного модуля.

   Смысл: модули пишут люди и модели, а не компилятор. Кривой JSON должен
   давать внятное «в уроке b01-l01, вопрос 3, нет поля correct», а не белый
   экран. Полная спецификация формата — в MODULE_FORMAT.md.

   errors   — модуль загрузить нельзя.
   warnings — загрузить можно, но что-то не по правилам.
   ========================================================================== */

(function (MLP) {
  'use strict';

  const FORMAT_VERSION = 1;

  const THEORY_TYPES = ['text', 'formula', 'definition', 'theorem', 'note', 'warn',
                        'robotics', 'listing', 'deep', 'heading'];
  const TRACKS = ['base', 'full'];
  const LEVELS = ['core', 'deep'];
  const STAGES = ['iDo', 'weDo', 'youDo'];

  function Report() {
    this.errors = [];
    this.warnings = [];
  }
  Report.prototype.err  = function (path, msg) { this.errors.push({ path, msg }); };
  Report.prototype.warn = function (path, msg) { this.warnings.push({ path, msg }); };
  Report.prototype.ok   = function () { return this.errors.length === 0; };

  const isStr = v => typeof v === 'string' && v.trim().length > 0;
  const isArr = v => Array.isArray(v);
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  const isNum = v => typeof v === 'number' && Number.isFinite(v);

  function checkTheoryBlock(b, path, r) {
    if (!isObj(b)) { r.err(path, 'блок теории должен быть объектом'); return; }
    if (!isStr(b.type)) { r.err(path + '.type', 'обязательное поле'); return; }
    if (THEORY_TYPES.indexOf(b.type) === -1) {
      r.err(path + '.type', 'неизвестный тип "' + b.type + '". Допустимо: ' + THEORY_TYPES.join(', '));
      return;
    }

    switch (b.type) {
      case 'text':
      case 'note':
      case 'warn':
      case 'robotics':
      case 'definition':
      case 'theorem':
        if (!isStr(b.html) && !isStr(b.tex)) {
          r.err(path, 'нужно поле html или tex');
        }
        break;
      case 'heading':
        if (!isStr(b.text)) r.err(path + '.text', 'обязательное поле');
        break;
      case 'formula':
        if (!isStr(b.tex)) r.err(path + '.tex', 'обязательное поле');
        break;
      case 'listing':
        if (!isStr(b.source)) r.err(path + '.source', 'обязательное поле');
        break;
      case 'deep':
        if (!isArr(b.blocks) || !b.blocks.length) {
          r.err(path + '.blocks', 'нужен непустой массив вложенных блоков');
        } else {
          b.blocks.forEach((sub, i) => {
            if (sub && sub.type === 'deep') {
              r.err(path + '.blocks[' + i + ']', 'блок deep нельзя вкладывать в deep');
            } else {
              checkTheoryBlock(sub, path + '.blocks[' + i + ']', r);
            }
          });
        }
        break;
    }
  }

  function checkVisual(v, path, r) {
    if (!isObj(v)) { r.err(path, 'должен быть объектом'); return; }
    const kind = v.kind || 'builder';
    if (kind !== 'builder' && kind !== 'spec') {
      r.err(path + '.kind', 'допустимо "builder" или "spec"');
      return;
    }
    if (kind === 'builder') {
      if (!isStr(v.builder)) { r.err(path + '.builder', 'обязательное поле для kind="builder"'); return; }
      if (MLP.plots && !MLP.plots.has(v.builder)) {
        r.err(path + '.builder', 'построитель "' + v.builder + '" не зарегистрирован. Доступны: ' +
              MLP.plots.list().join(', '));
      }
      if (v.controls !== undefined) {
        if (!isArr(v.controls)) r.err(path + '.controls', 'должен быть массивом');
        else v.controls.forEach((c, i) => {
          const p = path + '.controls[' + i + ']';
          if (!isObj(c)) { r.err(p, 'должен быть объектом'); return; }
          if (!isStr(c.id)) r.err(p + '.id', 'обязательное поле');
          if (!isStr(c.label)) r.warn(p + '.label', 'без подписи ползунок непонятен');
          ['min', 'max', 'value'].forEach(f => {
            if (!isNum(c[f])) r.err(p + '.' + f, 'должно быть числом');
          });
          if (isNum(c.min) && isNum(c.max) && c.min >= c.max) {
            r.err(p, 'min должен быть меньше max');
          }
        });
      }
    } else {
      if (!isArr(v.data)) r.err(path + '.data', 'для kind="spec" нужен массив data (формат Plotly)');
    }
  }

  function checkPractice(p, path, r) {
    if (!isObj(p)) { r.err(path, 'должен быть объектом'); return; }
    let any = false;
    STAGES.forEach(st => {
      if (p[st] === undefined) return;
      any = true;
      const s = p[st], sp = path + '.' + st;
      if (!isObj(s)) { r.err(sp, 'должен быть объектом'); return; }
      if (!isStr(s.title)) r.warn(sp + '.title', 'без заголовка блок выглядит голым');
      if (st === 'iDo' && !isStr(s.source)) r.err(sp + '.source', 'обязательное поле: код, который показываем');
      if (st === 'weDo' && !isStr(s.source)) r.err(sp + '.source', 'обязательное поле: код, который правит ученик');
      if (st === 'youDo') {
        if (!isStr(s.task)) r.err(sp + '.task', 'обязательное поле: формулировка задания');
        if (!isStr(s.tests)) r.err(sp + '.tests', 'обязательное поле: Python-ассерты для проверки');
        if (!isStr(s.solution)) r.warn(sp + '.solution', 'нет эталонного решения — ученику некуда подсмотреть');
      }
      if (s.packages !== undefined && !isArr(s.packages)) {
        r.err(sp + '.packages', 'должен быть массивом имён пакетов, например ["numpy"]');
      }
    });
    if (isObj(p.local)) {
      any = true;
      const lp = path + '.local';
      if (!isArr(p.local.steps) || !p.local.steps.length) {
        r.err(lp + '.steps', 'для этапа «на своей машине» нужен пошаговый список действий');
      }
      if (!isStr(p.local.expect)) {
        r.err(lp + '.expect', 'нужно показать, что должно получиться');
      }
    }
    if (!any) r.warn(path, 'нет ни одного этапа (iDo / weDo / youDo / local)');
  }

  function checkProblems(list, path, r) {
    if (!isArr(list)) { r.err(path, 'должен быть массивом'); return; }
    const seen = new Set();
    list.forEach((p, i) => {
      const pp = path + '[' + i + ']';
      if (!isObj(p)) { r.err(pp, 'должна быть объектом'); return; }
      if (!isStr(p.id)) r.err(pp + '.id', 'обязательное поле');
      else if (seen.has(p.id)) r.err(pp + '.id', 'повторяется: ' + p.id);
      else seen.add(p.id);
      if (!isStr(p.statement)) r.err(pp + '.statement', 'обязательное поле');
      if (!isNum(p.answer)) r.err(pp + '.answer', 'должен быть числом (проверка числовая)');
      if (p.tolerance !== undefined && !isNum(p.tolerance)) r.err(pp + '.tolerance', 'должно быть числом');
      if (!isArr(p.solution) || !p.solution.length) {
        r.warn(pp + '.solution', 'нет пошагового решения');
      }
    });
  }

  const TASK_KINDS = ['numeric', 'code', 'written', 'local'];

  /** Задания домашней работы и контрольной — общая проверка. */
  function checkTasks(list, path, r, seen) {
    if (!isArr(list)) { r.err(path, 'должен быть массивом заданий'); return; }
    if (!list.length) { r.warn(path, 'пустой список заданий'); return; }

    list.forEach((t, i) => {
      const tp = path + '[' + i + ']';
      if (!isObj(t)) { r.err(tp, 'задание должно быть объектом'); return; }

      if (!isStr(t.id)) r.err(tp + '.id', 'обязательное поле');
      else if (seen.has(t.id)) r.err(tp + '.id', 'повторяется: ' + t.id);
      else seen.add(t.id);

      if (!isStr(t.statement)) r.err(tp + '.statement', 'обязательное поле');
      if (t.solution !== undefined && !isArr(t.solution)) {
        r.err(tp + '.solution', 'массив шагов решения. Эталонный код для kind="code" кладётся в solutionCode');
      }

      const kind = t.kind || 'numeric';
      if (TASK_KINDS.indexOf(kind) === -1) {
        r.err(tp + '.kind', 'допустимо: ' + TASK_KINDS.join(', '));
        return;
      }
      if (t.points !== undefined && (!isNum(t.points) || t.points <= 0)) {
        r.err(tp + '.points', 'должно быть положительным числом');
      }

      if (kind === 'numeric') {
        if (!isNum(t.answer)) r.err(tp + '.answer', 'для kind="numeric" нужен числовой ответ');
        if (t.tolerance !== undefined && !isNum(t.tolerance)) {
          r.err(tp + '.tolerance', 'должно быть числом');
        }
      } else if (kind === 'code') {
        if (!isStr(t.tests)) r.err(tp + '.tests', 'для kind="code" нужны Python-ассерты');
        if (!isStr(t.starter)) r.warn(tp + '.starter', 'нет заготовки кода — редактор будет пустым');
        if (!isStr(t.solutionCode)) r.warn(tp + '.solutionCode', 'нет эталонного кода — некуда подсмотреть');
        if (t.packages !== undefined && !isArr(t.packages)) {
          r.err(tp + '.packages', 'должен быть массивом имён пакетов');
        }
      } else if (kind === 'written') {
        if (!isStr(t.reference)) r.err(tp + '.reference', 'для kind="written" нужен эталонный ответ');
        if (!isArr(t.criteria) || !t.criteria.length) {
          r.warn(tp + '.criteria', 'без критериев самопроверка превращается в угадайку');
        }
      } else if (kind === 'local') {
        if (!isArr(t.steps) || !t.steps.length) {
          r.err(tp + '.steps', 'для kind="local" нужен пошаговый список действий');
        }
        if (!isStr(t.expect)) {
          r.err(tp + '.expect', 'нужно показать, что должно получиться — иначе сверяться не с чем');
        }
      }
    });
  }

  function checkHomework(hw, path, r) {
    if (!isObj(hw)) { r.err(path, 'должно быть объектом'); return; }
    if (!isStr(hw.title)) r.warn(path + '.title', 'нет заголовка домашнего задания');
    if (hw.deadlineDays !== undefined && !isNum(hw.deadlineDays)) {
      r.err(path + '.deadlineDays', 'должно быть числом дней');
    }
    checkTasks(hw.tasks, path + '.tasks', r, new Set());
  }

  function checkExam(ex, path, r) {
    if (!isObj(ex)) { r.err(path, 'должна быть объектом'); return; }
    if (!isStr(ex.title)) r.warn(path + '.title', 'нет названия контрольной');
    if (ex.passRatio !== undefined) {
      if (!isNum(ex.passRatio) || ex.passRatio <= 0 || ex.passRatio > 1) {
        r.err(path + '.passRatio', 'доля для зачёта, число в диапазоне (0, 1]');
      }
    }
    if (!isArr(ex.tasks) || !ex.tasks.length) {
      r.err(path + '.tasks', 'в контрольной должно быть хотя бы одно задание');
      return;
    }
    if (ex.tasks.length < 4) {
      r.warn(path + '.tasks', 'меньше четырёх заданий — для контрольной по модулю маловато');
    }
    checkTasks(ex.tasks, path + '.tasks', r, new Set());
  }

  function checkQuiz(list, path, r) {
    if (!isArr(list)) { r.err(path, 'должен быть массивом'); return; }
    if (list.length < 3) r.warn(path, 'вопросов меньше трёх — тест почти ничего не проверяет');
    list.forEach((q, i) => {
      const qp = path + '[' + i + ']';
      if (!isObj(q)) { r.err(qp, 'должен быть объектом'); return; }
      if (!isStr(q.q)) r.err(qp + '.q', 'обязательное поле');
      if (!isArr(q.options) || q.options.length < 2) {
        r.err(qp + '.options', 'нужно минимум два варианта');
        return;
      }
      if (!Number.isInteger(q.correct) || q.correct < 0 || q.correct >= q.options.length) {
        r.err(qp + '.correct', 'индекс верного ответа вне диапазона 0..' + (q.options.length - 1));
      }
      if (!isStr(q.explain)) r.warn(qp + '.explain', 'без разбора ошибка ничему не учит');
    });
  }

  function checkLesson(l, path, r, ids) {
    if (!isObj(l)) { r.err(path, 'урок должен быть объектом'); return; }

    if (!isStr(l.id)) r.err(path + '.id', 'обязательное поле');
    else if (ids.has(l.id)) r.err(path + '.id', 'идентификатор урока повторяется: ' + l.id);
    else ids.add(l.id);

    if (!isStr(l.title)) r.err(path + '.title', 'обязательное поле');

    if (l.level !== undefined && LEVELS.indexOf(l.level) === -1) {
      r.err(path + '.level', 'допустимо: ' + LEVELS.join(', '));
    }
    if (l.durationMin !== undefined && !isNum(l.durationMin)) {
      r.err(path + '.durationMin', 'должно быть числом минут');
    }
    if (l.objectives !== undefined && !isArr(l.objectives)) {
      r.err(path + '.objectives', 'должен быть массивом строк');
    } else if (!l.objectives || !l.objectives.length) {
      r.warn(path + '.objectives', 'не заявлены цели урока');
    }

    if (!isArr(l.theory) || !l.theory.length) {
      r.err(path + '.theory', 'нужен непустой массив блоков теории');
    } else {
      l.theory.forEach((b, i) => checkTheoryBlock(b, path + '.theory[' + i + ']', r));
    }

    if (l.visual !== undefined)   checkVisual(l.visual, path + '.visual', r);
    if (l.practice !== undefined) checkPractice(l.practice, path + '.practice', r);
    if (l.problems !== undefined) checkProblems(l.problems, path + '.problems', r);

    if (l.quiz === undefined) r.warn(path + '.quiz', 'без теста урок нельзя засчитать пройденным');
    else checkQuiz(l.quiz, path + '.quiz', r);

    if (l.homework !== undefined) checkHomework(l.homework, path + '.homework', r);

    if (l.summary !== undefined) {
      if (!isObj(l.summary)) r.err(path + '.summary', 'должен быть объектом');
      else {
        if (l.summary.points !== undefined && !isArr(l.summary.points)) {
          r.err(path + '.summary.points', 'должен быть массивом строк');
        }
        if (l.summary.cards !== undefined) {
          if (!isArr(l.summary.cards)) r.err(path + '.summary.cards', 'должен быть массивом');
          else l.summary.cards.forEach((c, i) => {
            if (!isObj(c) || !isStr(c.tex)) {
              r.err(path + '.summary.cards[' + i + '].tex', 'обязательное поле');
            }
          });
        }
      }
    }

    if (!isArr(l.refs) || !l.refs.length) {
      r.warn(path + '.refs', 'урок без ссылок на учебники — так нельзя');
    } else {
      l.refs.forEach((ref, i) => {
        const rp = path + '.refs[' + i + ']';
        if (!isObj(ref)) { r.err(rp, 'должен быть объектом'); return; }
        if (!isStr(ref.source)) r.err(rp + '.source', 'обязательное поле: название учебника');
        if (!isStr(ref.locator)) r.warn(rp + '.locator', 'нет раздела или номера уравнения');
      });
    }
  }

  /**
   * Проверить пакет модуля.
   * @param {object} mod  разобранный JSON
   * @returns {{errors:Array, warnings:Array, ok:function}}
   */
  function validateModule(mod) {
    const r = new Report();

    if (!isObj(mod)) { r.err('', 'пакет должен быть объектом JSON'); return r; }

    if (mod.formatVersion !== FORMAT_VERSION) {
      r.err('formatVersion', 'ожидается ' + FORMAT_VERSION + ', получено ' + JSON.stringify(mod.formatVersion));
    }
    if (!isStr(mod.id))    r.err('id', 'обязательное поле');
    if (!isStr(mod.title)) r.err('title', 'обязательное поле');
    if (!isStr(mod.branch)) r.warn('branch', 'модуль не привязан к ветке — попадёт в «Прочее»');
    if (mod.track !== undefined && TRACKS.indexOf(mod.track) === -1) {
      r.err('track', 'допустимо: ' + TRACKS.join(', '));
    }
    if (mod.sources !== undefined && !isArr(mod.sources)) {
      r.err('sources', 'должен быть массивом');
    } else if (!mod.sources || !mod.sources.length) {
      r.warn('sources', 'не указаны учебники модуля');
    }
    if (mod.prerequisites !== undefined && !isArr(mod.prerequisites)) {
      r.err('prerequisites', 'должен быть массивом идентификаторов модулей');
    }

    if (mod.exam !== undefined) checkExam(mod.exam, 'exam', r);

    if (!isArr(mod.sections) || !mod.sections.length) {
      r.err('sections', 'нужен непустой массив разделов');
      return r;
    }

    const lessonIds = new Set();
    const sectionIds = new Set();
    let lessonCount = 0;

    mod.sections.forEach((s, i) => {
      const sp = 'sections[' + i + ']';
      if (!isObj(s)) { r.err(sp, 'раздел должен быть объектом'); return; }
      if (!isStr(s.id)) r.err(sp + '.id', 'обязательное поле');
      else if (sectionIds.has(s.id)) r.err(sp + '.id', 'идентификатор раздела повторяется: ' + s.id);
      else sectionIds.add(s.id);
      if (!isStr(s.title)) r.err(sp + '.title', 'обязательное поле');
      if (!isArr(s.lessons)) { r.err(sp + '.lessons', 'должен быть массивом уроков'); return; }
      if (!s.lessons.length) r.warn(sp + '.lessons', 'раздел без уроков');
      s.lessons.forEach((l, j) => {
        lessonCount++;
        checkLesson(l, sp + '.lessons[' + j + ']', r, lessonIds);
      });
    });

    if (lessonCount === 0) r.err('sections', 'в модуле нет ни одного урока');

    return r;
  }

  /** Человекочитаемый текст отчёта — для консоли и модалки. */
  function formatReport(rep, moduleName) {
    const lines = [];
    if (rep.errors.length) {
      lines.push('Ошибки (' + rep.errors.length + '):');
      rep.errors.forEach(e => lines.push('  • ' + (e.path || '(корень)') + ' — ' + e.msg));
    }
    if (rep.warnings.length) {
      if (lines.length) lines.push('');
      lines.push('Замечания (' + rep.warnings.length + '):');
      rep.warnings.forEach(w => lines.push('  • ' + (w.path || '(корень)') + ' — ' + w.msg));
    }
    if (!lines.length) lines.push('Модуль в порядке.');
    return (moduleName ? '[' + moduleName + ']\n' : '') + lines.join('\n');
  }

  MLP.validator = { validateModule, formatReport, FORMAT_VERSION, THEORY_TYPES, TASK_KINDS };
})(window.MLP);
