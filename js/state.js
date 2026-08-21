/* ============================================================================
   state.js — прогресс, успеваемость, расписание. Всё в localStorage.

   Единственное место, которое знает про хранилище. Всё остальное ходит сюда.
   Даты везде локальные, в формате YYYY-MM-DD: учебный день — это календарный
   день пользователя, а не UTC.
   ========================================================================== */

(function (MLP) {
  'use strict';

  const KEY_BASE = 'mlp.state.v2';
  const DEFAULT_COURSE_ID = 'ml-robotics';
  const OLD_KEYS = ['mlp.state.v1'];
  const SCHEMA = 2;

  // Ключ существующего курса остаётся буквально 'mlp.state.v2' — у
  // вернувшихся пользователей прогресс уже лежит под этим именем, миграция
  // не нужна. У новых курсов — свой суффикс, чтобы прогресс не смешивался.
  let KEY = KEY_BASE;

  const blank = () => ({
    schema: SCHEMA,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    last: null,                 // {moduleId, lessonId}
    lessons: {},                // "moduleId/lessonId" -> запись урока
    exams: {},                  // moduleId -> контрольная работа
    daily: {},                  // "YYYY-MM-DD" -> активность за день
    ui: {
      openModules: {},
      openStages: {},
      track: 'all',
      view: 'plan',      // plan — по учебному плану, subject — по предметам
      deep: true         // показывать углублённые модули (расширенная программа)
    },
    schedule: {
      enabled: false,
      startDate: null,          // YYYY-MM-DD
      weekdays: [1, 2, 3, 4, 5],// 0 = воскресенье … 6 = суббота
      lessonsPerDay: 1,
      minutesPerDay: 45,
      queue: []                 // упорядоченный список moduleId — учебный план
    },
    settings: {
      quizThreshold: 4,
      examPassRatio: 0.7,       // доля баллов для зачёта по контрольной
      tutorEndpoint: 'http://localhost:11434/v1',
      tutorModel: '',
      tutorEnabled: false
    }
  });

  const blankLesson = () => ({
    firstOpenedAt: null,
    timeSpent: 0,
    code: {},
    youDoPassed: false,
    localDone: false,          // задание «на своей машине» отмечено выполненным
    problems: {},
    quiz: { attempts: 0, best: 0, total: 0, passed: false, answers: null },
    hw: { tasks: {}, score: 0, total: 0, completedAt: null },
    confirmed: false,
    completedAt: null
  });

  const blankExam = () => ({
    tasks: {},                  // taskId -> {value, correct, at}
    attempts: 0,
    best: 0,
    total: 0,
    lastScore: 0,
    passed: false,
    passedAt: null,
    lastAt: null,
    revealed: false             // после сдачи работы показываем разбор
  });

  const blankDay = () => ({
    seconds: 0,
    lessons: [],                // "moduleId/lessonId", завершённые в этот день
    problems: 0,                // верно решённых задач
    hwTasks: 0,                 // верно сданных заданий ДЗ
    quizzes: 0,                 // сданных тестов
    exams: 0                    // сданных контрольных
  });

  /* ---------- даты ---------- */

  function ymd(d) {
    const x = d || new Date();
    return x.getFullYear() + '-' +
           String(x.getMonth() + 1).padStart(2, '0') + '-' +
           String(x.getDate()).padStart(2, '0');
  }

  function parseYmd(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    if (!m) return null;
    return new Date(+m[1], +m[2] - 1, +m[3]);
  }

  function shiftDays(dateStr, n) {
    const d = parseYmd(dateStr) || new Date();
    d.setDate(d.getDate() + n);
    return ymd(d);
  }

  function daysBetween(a, b) {
    const da = parseYmd(a), db = parseYmd(b);
    if (!da || !db) return 0;
    return Math.round((db - da) / 86400000);
  }

  /* ---------- загрузка ---------- */

  function migrate(old) {
    // Схема 1 → 2: добавились daily, exams, schedule и hw в уроках.
    const fresh = blank();
    fresh.createdAt = old.createdAt || Date.now();
    fresh.last = old.last || null;
    fresh.ui = Object.assign(fresh.ui, old.ui || {});
    fresh.settings = Object.assign(fresh.settings, old.settings || {});
    Object.keys(old.lessons || {}).forEach(k => {
      fresh.lessons[k] = Object.assign(blankLesson(), old.lessons[k]);
      fresh.lessons[k].hw = Object.assign(blankLesson().hw, old.lessons[k].hw || {});
    });
    return fresh;
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.schema === SCHEMA) {
          const fresh = blank();
          parsed.ui = Object.assign(fresh.ui, parsed.ui || {});
          parsed.settings = Object.assign(fresh.settings, parsed.settings || {});
          parsed.schedule = Object.assign(fresh.schedule, parsed.schedule || {});
          parsed.lessons = parsed.lessons || {};
          parsed.exams = parsed.exams || {};
          parsed.daily = parsed.daily || {};
          return parsed;
        }
      }
      // Пробуем поднять прогресс со старой схемы, чтобы не потерять его.
      // Актуально только для курса по умолчанию — легаси-данные могли
      // остаться только под ним.
      for (const ok of (KEY === KEY_BASE ? OLD_KEYS : [])) {
        const legacy = localStorage.getItem(ok);
        if (legacy) {
          const parsed = JSON.parse(legacy);
          if (parsed && parsed.lessons) {
            console.info('Переношу прогресс со схемы ' + parsed.schema + ' на ' + SCHEMA);
            return migrate(parsed);
          }
        }
      }
      return blank();
    } catch (e) {
      console.error('Прогресс повреждён, начинаю заново:', e);
      return blank();
    }
  }

  let data = null;
  let saveTimer = null;

  function save(immediate) {
    data.updatedAt = Date.now();
    const write = () => {
      try { localStorage.setItem(KEY, JSON.stringify(data)); }
      catch (e) {
        console.error('Не удалось сохранить прогресс:', e);
        MLP.util.toast('Не удалось сохранить прогресс: ' + e.message, 'err', 6000);
      }
    };
    clearTimeout(saveTimer);
    if (immediate) { write(); return; }
    saveTimer = setTimeout(write, 350);
  }

  const key = (m, l) => m + '/' + l;

  const State = {

    init(courseId) {
      KEY = (!courseId || courseId === DEFAULT_COURSE_ID) ? KEY_BASE : KEY_BASE + '.' + courseId;
      data = load();
      return this;
    },
    raw() { return data; },

    today: () => ymd(),
    ymd, parseYmd, shiftDays, daysBetween,

    /* ====================================================================
       Урок
       ==================================================================== */

    lesson(moduleId, lessonId) {
      const k = key(moduleId, lessonId);
      if (!data.lessons[k]) data.lessons[k] = blankLesson();
      const rec = data.lessons[k];
      const b = blankLesson();
      for (const f in b) if (!(f in rec)) rec[f] = b[f];
      if (!rec.hw) rec.hw = b.hw;
      return rec;
    },

    peek(moduleId, lessonId) { return data.lessons[key(moduleId, lessonId)] || null; },

    markOpened(moduleId, lessonId) {
      const rec = this.lesson(moduleId, lessonId);
      if (!rec.firstOpenedAt) rec.firstOpenedAt = Date.now();
      data.last = { moduleId, lessonId };
      save();
      return rec;
    },

    addTime(moduleId, lessonId, seconds) {
      const rec = this.lesson(moduleId, lessonId);
      rec.timeSpent = (rec.timeSpent || 0) + seconds;
      this.day().seconds += seconds;
      save();
    },

    saveCode(moduleId, lessonId, stageId, source) {
      this.lesson(moduleId, lessonId).code[stageId] = source;
      save();
    },

    getCode(moduleId, lessonId, stageId) {
      const rec = this.peek(moduleId, lessonId);
      return rec && rec.code ? rec.code[stageId] : undefined;
    },

    setProblem(moduleId, lessonId, problemId, value, correct) {
      const rec = this.lesson(moduleId, lessonId);
      const was = rec.problems[problemId];
      rec.problems[problemId] = { value, correct, at: Date.now() };
      if (correct && !(was && was.correct)) this.day().problems += 1;
      save();
    },

    setQuiz(moduleId, lessonId, score, total, answers) {
      const rec = this.lesson(moduleId, lessonId);
      const wasPassed = rec.quiz.passed;
      rec.quiz.attempts += 1;
      rec.quiz.total = total;
      rec.quiz.best = Math.max(rec.quiz.best || 0, score);
      rec.quiz.answers = answers;
      if (rec.quiz.best >= Math.min(data.settings.quizThreshold, total)) rec.quiz.passed = true;
      if (rec.quiz.passed && !wasPassed) this.day().quizzes += 1;
      save(true);
      return rec.quiz;
    },

    setConfirmed(moduleId, lessonId, on) {
      const rec = this.lesson(moduleId, lessonId);
      rec.confirmed = !!on;
      this.refreshCompletion(moduleId, lessonId);
      save(true);
      return rec;
    },

    setYouDoPassed(moduleId, lessonId, on) {
      const rec = this.lesson(moduleId, lessonId);
      rec.youDoPassed = !!on;
      this.refreshCompletion(moduleId, lessonId);
      save(true);
    },

    setLocalDone(moduleId, lessonId, on) {
      const rec = this.lesson(moduleId, lessonId);
      rec.localDone = !!on;
      save(true);
    },

    /** Урок пройден, когда сдан тест и подтверждено понимание. */
    refreshCompletion(moduleId, lessonId) {
      const rec = this.lesson(moduleId, lessonId);
      const done = rec.quiz.passed && rec.confirmed;
      const was = !!rec.completedAt;
      rec.completedAt = done ? (rec.completedAt || Date.now()) : null;
      if (done && !was) {
        const d = this.day();
        const id = key(moduleId, lessonId);
        if (d.lessons.indexOf(id) === -1) d.lessons.push(id);
      }
      return done;
    },

    isDone(moduleId, lessonId) {
      const rec = this.peek(moduleId, lessonId);
      return !!(rec && rec.completedAt);
    },

    isStarted(moduleId, lessonId) {
      const rec = this.peek(moduleId, lessonId);
      return !!(rec && rec.firstOpenedAt);
    },

    /* ====================================================================
       Домашнее задание
       ==================================================================== */

    setHwTask(moduleId, lessonId, taskId, value, correct) {
      const rec = this.lesson(moduleId, lessonId);
      const was = rec.hw.tasks[taskId];
      rec.hw.tasks[taskId] = { value, correct, at: Date.now() };
      if (correct && !(was && was.correct)) this.day().hwTasks += 1;
      save();
    },

    /**
     * Записать балл за ДЗ. Считает вызывающая сторона (assignments.scoreOf),
     * потому что вес задания задаётся в самом уроке полем points.
     */
    refreshHw(moduleId, lessonId, score, total) {
      const rec = this.lesson(moduleId, lessonId);
      rec.hw.score = score;
      rec.hw.total = total;
      rec.hw.completedAt = (total > 0 && score >= total) ? (rec.hw.completedAt || Date.now()) : null;
      save();
      return rec.hw;
    },

    /* ====================================================================
       Контрольная по модулю
       ==================================================================== */

    exam(moduleId) {
      if (!data.exams[moduleId]) data.exams[moduleId] = blankExam();
      const e = data.exams[moduleId];
      const b = blankExam();
      for (const f in b) if (!(f in e)) e[f] = b[f];
      return e;
    },

    peekExam(moduleId) { return data.exams[moduleId] || null; },

    setExamTask(moduleId, taskId, value, correct) {
      const e = this.exam(moduleId);
      e.tasks[taskId] = { value, correct, at: Date.now() };
      save();
    },

    submitExam(moduleId, score, total) {
      const e = this.exam(moduleId);
      const wasPassed = e.passed;
      e.attempts += 1;
      e.total = total;
      e.lastScore = score;
      e.best = Math.max(e.best || 0, score);
      e.lastAt = Date.now();
      e.revealed = true;
      if (total > 0 && e.best / total >= data.settings.examPassRatio) {
        e.passed = true;
        e.passedAt = e.passedAt || Date.now();
      }
      if (e.passed && !wasPassed) this.day().exams += 1;
      save(true);
      return { score, total, passed: e.passed, best: e.best };
    },

    /** Пересдача: ответы стираются, история попыток и лучший балл остаются. */
    resetExam(moduleId) {
      const e = this.exam(moduleId);
      e.tasks = {};
      e.revealed = false;
      save(true);
    },

    /* ====================================================================
       Посуточная активность
       ==================================================================== */

    day(dateStr) {
      const d = dateStr || ymd();
      if (!data.daily[d]) data.daily[d] = blankDay();
      const rec = data.daily[d];
      const b = blankDay();
      for (const f in b) if (!(f in rec)) rec[f] = b[f];
      return rec;
    },

    peekDay(dateStr) { return data.daily[dateStr] || null; },

    daily() { return data.daily; },

    /** Все дни от from до to включительно, даже пустые. */
    dayRange(fromYmd, toYmd) {
      const out = [];
      let cur = fromYmd;
      let guard = 0;
      while (guard++ < 2000) {
        const rec = data.daily[cur] || null;
        out.push({ date: cur, rec });
        if (cur === toYmd) break;
        cur = shiftDays(cur, 1);
      }
      return out;
    },

    /* ====================================================================
       Расписание
       ==================================================================== */

    schedule() { return data.schedule; },

    setSchedule(patch) {
      Object.assign(data.schedule, patch);
      if (!data.schedule.startDate) data.schedule.startDate = ymd();
      save(true);
      return data.schedule;
    },

    queueAdd(moduleId) {
      const q = data.schedule.queue;
      if (q.indexOf(moduleId) === -1) q.push(moduleId);
      save(true);
      return q;
    },

    /** Задать очередь целиком. Именно перезаписать, а не дописать. */
    queueSet(ids) {
      const seen = new Set();
      data.schedule.queue = (ids || []).filter(id => {
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });
      save(true);
      return data.schedule.queue;
    },

    queueRemove(moduleId) {
      data.schedule.queue = data.schedule.queue.filter(id => id !== moduleId);
      save(true);
      return data.schedule.queue;
    },

    queueMove(moduleId, delta) {
      const q = data.schedule.queue;
      const i = q.indexOf(moduleId);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= q.length) return q;
      q.splice(j, 0, q.splice(i, 1)[0]);
      save(true);
      return q;
    },

    /* ====================================================================
       Навигация и настройки
       ==================================================================== */

    last() { return data.last; },

    isModuleOpen(id) { return !!data.ui.openModules[id]; },
    toggleModule(id, on) {
      data.ui.openModules[id] = on === undefined ? !data.ui.openModules[id] : !!on;
      save();
      return data.ui.openModules[id];
    },

    track() { return data.ui.track || 'all'; },
    setTrack(t) { data.ui.track = t; save(); },

    view() { return data.ui.view || 'plan'; },
    setView(v) { data.ui.view = v; save(); },

    deep() { return data.ui.deep !== false; },
    setDeep(on) { data.ui.deep = !!on; save(); },

    isStageOpen(n) { return !!data.ui.openStages[n]; },
    toggleStage(n, on) {
      data.ui.openStages[n] = on === undefined ? !data.ui.openStages[n] : !!on;
      save();
      return data.ui.openStages[n];
    },

    settings() { return data.settings; },
    setSetting(k, v) { data.settings[k] = v; save(true); },

    /* ====================================================================
       Сводки
       ==================================================================== */

    moduleStats(moduleId, lessonIds) {
      let done = 0, started = 0, time = 0;
      let quizSum = 0, quizCnt = 0, quizMax = 0;
      let hwDone = 0, hwTotal = 0;

      lessonIds.forEach(id => {
        const rec = this.peek(moduleId, id);
        if (!rec) return;
        if (rec.firstOpenedAt) started++;
        if (rec.completedAt) done++;
        time += rec.timeSpent || 0;
        if (rec.quiz && rec.quiz.attempts) {
          quizSum += rec.quiz.best;
          quizMax += rec.quiz.total || 0;
          quizCnt++;
        }
        if (rec.hw && rec.hw.total) {
          hwDone += rec.hw.score;
          hwTotal += rec.hw.total;
        }
      });

      const exam = this.peekExam(moduleId);
      return {
        total: lessonIds.length,
        done, started, time,
        quizAvg: quizMax ? quizSum / quizMax : null,
        quizCount: quizCnt,
        hwDone, hwTotal,
        exam: exam ? { best: exam.best, total: exam.total, passed: exam.passed, attempts: exam.attempts } : null
      };
    },

    /* ====================================================================
       Экспорт / импорт / сброс
       ==================================================================== */

    export() { return JSON.stringify(data, null, 2); },

    import(text) {
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object') throw new Error('Это не объект JSON');
      if (!parsed.lessons || typeof parsed.lessons !== 'object') throw new Error('Нет раздела lessons');
      if (parsed.schema === SCHEMA) {
        data = Object.assign(blank(), parsed);
      } else if (parsed.schema === 1) {
        data = migrate(parsed);
        MLP.util.toast('Прогресс перенесён со старой схемы', 'warn', 5000);
      } else {
        throw new Error('Схема ' + parsed.schema + ', поддерживаются 1 и ' + SCHEMA);
      }
      save(true);
      return data;
    },

    reset() { data = blank(); save(true); }
  };

  MLP.state = State;
})(window.MLP);
