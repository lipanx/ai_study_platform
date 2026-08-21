/* ============================================================================
   curriculum.js — учебный план как лестница.

   У программы две структуры, и обе настоящие:

     • registry.json   — каталог по предметам: ветки A–E, что вообще бывает
     • curriculum.json — лестница из ступеней: что открывать завтра утром

   Этот файл отвечает за вторую и умеет отвечать на вопросы вида
   «на какой ступени этот модуль», «что уже открыто», «что дальше».
   ========================================================================== */

(function (MLP) {
  'use strict';

  const C = {
    data: null,
    stages: [],
    parts: [],
    _byModule: {}    // moduleId -> {stage, role}
  };

  /**
   * courseEntry — {id,title,root,registry,curriculum} из courses.js.
   * Без аргумента (обратная совместимость) — старое поведение: data/curriculum.json.
   */
  C.load = async function (courseEntry) {
    // Без courseEntry вообще (старый вызов) — поведение по умолчанию.
    // С courseEntry, но без поля curriculum — у курса просто нет лестницы,
    // это не ошибка и не повод показывать план другого курса.
    if (courseEntry && !courseEntry.curriculum) {
      C.data = null; C.stages = []; C.parts = []; C._byModule = {};
      return null;
    }
    const url = (courseEntry && courseEntry.curriculum) || 'data/curriculum.json';
    let json;
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      json = await res.json();
    } catch (e) {
      console.warn('Учебный план не загрузился, останется только вид по предметам:', e.message);
      C.data = null; C.stages = []; C.parts = []; C._byModule = {};
      return null;
    }

    C.data = json;
    C.stages = json.stages || [];
    C.parts = json.parts || [];

    C._byModule = {};
    C.stages.forEach(st => {
      (st.main || []).forEach(id => { C._byModule[id] = { stage: st.n, role: 'main' }; });
      (st.deep || []).forEach(id => { C._byModule[id] = { stage: st.n, role: 'deep' }; });
    });

    // Модуль, забытый в плане, — это ошибка данных, а не мелочь: он выпадет
    // из очереди обучения. Ругаемся в консоль, чтобы заметить сразу.
    const orphans = MLP.registry.catalog
      .map(m => m.id)
      .filter(id => !C._byModule[id]);
    if (orphans.length) {
      console.warn('Модули вне учебного плана (' + orphans.length + '): ' + orphans.join(', '));
    }
    C.orphans = orphans;

    return C;
  };

  C.ready = function () { return !!C.data; };

  C.placeOf = function (moduleId) { return C._byModule[moduleId] || null; };

  C.stage = function (n) { return C.stages.find(s => s.n === n) || null; };

  C.partOf = function (stageN) {
    const st = C.stage(stageN);
    return st ? C.parts.find(p => p.id === st.part) : null;
  };

  /** Модули ступени в порядке «сначала основной путь, потом углубление». */
  C.modulesOf = function (stageN, includeDeep) {
    const st = C.stage(stageN);
    if (!st) return [];
    const ids = (st.main || []).slice();
    if (includeDeep !== false) ids.push.apply(ids, st.deep || []);
    return ids
      .map(id => MLP.registry.entry(id))
      .filter(Boolean);
  };

  /** Весь план плоским списком, в порядке прохождения. */
  C.orderedModules = function (includeDeep) {
    const out = [];
    C.stages.forEach(st => {
      (st.main || []).forEach(id => out.push({ id, stage: st.n, role: 'main' }));
      if (includeDeep !== false) (st.deep || []).forEach(id => out.push({ id, stage: st.n, role: 'deep' }));
    });
    return out;
  };

  /**
   * Прогресс по ступени. Для загруженных модулей считаем по факту,
   * для ненаписанных берём оценку из реестра — иначе лестница будет врать,
   * что ты прошёл ступень, в которой ещё нет ни одного урока.
   */
  C.stageStats = function (stageN, includeDeep) {
    const mods = C.modulesOf(stageN, includeDeep);
    let lessons = 0, done = 0, ready = 0, exact = 0;

    mods.forEach(m => {
      if (MLP.registry.isLoaded(m.id)) {
        const ids = MLP.registry.lessonIds(m.id);
        if (ids.length) {
          const st = MLP.state.moduleStats(m.id, ids);
          lessons += st.total;
          done += st.done;
          exact++;
          if (m.status === 'ready') ready++;
          return;
        }
      }
      lessons += m.estLessons || 8;
      if (m.status === 'ready') ready++;
    });

    return {
      modules: mods.length,
      ready,
      exact,
      lessons,
      done,
      pct: lessons ? Math.round(100 * done / lessons) : 0,
      complete: lessons > 0 && done === lessons
    };
  };

  /** Первая ступень, которая ещё не пройдена целиком. */
  C.currentStage = function (includeDeep) {
    for (const st of C.stages) {
      if (!C.stageStats(st.n, includeDeep).complete) return st.n;
    }
    return C.stages.length ? C.stages[C.stages.length - 1].n : 0;
  };

  /** Сводка по всему плану. */
  C.totals = function (includeDeep) {
    let lessons = 0, done = 0, modules = 0, ready = 0;
    C.stages.forEach(st => {
      const s = C.stageStats(st.n, includeDeep);
      lessons += s.lessons; done += s.done; modules += s.modules; ready += s.ready;
    });
    return { lessons, done, modules, ready, pct: lessons ? Math.round(100 * done / lessons) : 0 };
  };

  MLP.curriculum = C;
})(window.MLP);
