/* ============================================================================
   registry.js — каталог учебных модулей и их загрузка.

   Реестр (data/registry.json) описывает ВСЮ программу, включая ещё не
   написанные модули: они видны в дереве со статусом «запланирован».
   Файл пакета грузится только когда в модуль реально заходят.

   Импортированные вручную модули живут в localStorage и подмешиваются
   в каталог наравне с файловыми.
   ========================================================================== */

(function (MLP) {
  'use strict';

  const IMPORT_KEY_BASE = 'mlp.imported.v1';

  const R = {
    registry: null,       // разобранный registry.json
    root: 'data',         // корень текущего курса — префикс для entry.file
    courseId: null,       // id текущего курса, для namespacing localStorage
    branches: [],         // [{id,title,color}]
    catalog: [],          // [{id,title,branch,track,status,file,description,sources,source:'file'|'imported'}]
    packs: {},            // id -> загруженный пакет модуля
    _loading: {}          // id -> Promise, чтобы не грузить дважды
  };

  function importKey() {
    return R.courseId ? IMPORT_KEY_BASE + '.' + R.courseId : IMPORT_KEY_BASE;
  }

  /* ---------- импортированные модули ---------- */

  function readImported() {
    try {
      const raw = localStorage.getItem(importKey());
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      console.error('Импортированные модули повреждены:', e);
      return {};
    }
  }

  function writeImported(map) {
    try {
      localStorage.setItem(importKey(), JSON.stringify(map));
      return true;
    } catch (e) {
      console.error(e);
      MLP.util.toast('Не удалось сохранить модуль: ' + e.message, 'err', 6000);
      return false;
    }
  }

  /* ---------- загрузка реестра ---------- */

  /**
   * courseEntry — {id,title,root,registry,curriculum} из courses.js.
   * Без аргумента (обратная совместимость) — старое поведение: data/registry.json.
   */
  R.loadRegistry = async function (courseEntry) {
    const url = (courseEntry && courseEntry.registry) || 'data/registry.json';
    R.root = (courseEntry && courseEntry.root) || 'data';
    R.courseId = (courseEntry && courseEntry.id) || null;

    let reg;
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + res.statusText);
      reg = await res.json();
    } catch (e) {
      // Самая частая причина — открыли index.html двойным кликом (file://).
      const viaFile = location.protocol === 'file:';
      throw new Error(
        viaFile
          ? 'Страница открыта как файл (file://), браузер запрещает читать ' + url + '. ' +
            'Запусти start.bat и открой http://localhost:8000'
          : 'Не удалось прочитать ' + url + ': ' + e.message
      );
    }

    R.registry = reg;
    R.branches = Array.isArray(reg.branches) ? reg.branches : [];

    const fileMods = (Array.isArray(reg.modules) ? reg.modules : []).map(m =>
      Object.assign({ status: 'planned', track: 'base', source: 'file' }, m)
    );

    const imported = readImported();
    const importedMods = Object.keys(imported).map(id => {
      const pack = imported[id];
      return {
        id: pack.id,
        title: pack.title,
        branch: pack.branch || '?',
        track: pack.track || 'base',
        status: 'ready',
        description: pack.description || '',
        sources: pack.sources || [],
        source: 'imported'
      };
    });

    // Импортированный модуль перекрывает одноимённый файловый.
    const byId = {};
    fileMods.forEach(m => { byId[m.id] = m; });
    importedMods.forEach(m => { byId[m.id] = m; });
    R.catalog = Object.keys(byId).map(k => byId[k]);

    // Пакеты из localStorage сразу считаем загруженными.
    Object.keys(imported).forEach(id => { R.packs[id] = imported[id]; });

    return R;
  };

  /* ---------- загрузка пакета ---------- */

  R.entry = function (moduleId) {
    return R.catalog.find(m => m.id === moduleId) || null;
  };

  R.isLoaded = function (moduleId) { return !!R.packs[moduleId]; };

  /**
   * Загрузить пакет модуля. Валидация обязательна: битый модуль
   * не попадает в память, вместо этого летит ошибка с отчётом.
   */
  R.loadModule = function (moduleId) {
    if (R.packs[moduleId]) return Promise.resolve(R.packs[moduleId]);
    if (R._loading[moduleId]) return R._loading[moduleId];

    const entry = R.entry(moduleId);
    if (!entry) return Promise.reject(new Error('Модуль "' + moduleId + '" не найден в реестре'));
    if (!entry.file) {
      return Promise.reject(new Error('Модуль «' + entry.title + '» ещё не написан (статус: ' + entry.status + ')'));
    }

    const url = R.root + '/' + entry.file.replace(/^data\//, '');

    R._loading[moduleId] = (async () => {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error('Не удалось прочитать ' + url + ' (HTTP ' + res.status + ')');

      let pack;
      try {
        pack = await res.json();
      } catch (e) {
        throw new Error(url + ' — некорректный JSON: ' + e.message);
      }

      const rep = MLP.validator.validateModule(pack);
      if (!rep.ok()) {
        console.error(MLP.validator.formatReport(rep, url));
        const err = new Error('Модуль не прошёл проверку. Подробности в консоли браузера (F12).');
        err.report = rep;
        throw err;
      }
      if (rep.warnings.length) {
        console.warn(MLP.validator.formatReport(rep, url));
      }
      if (pack.id !== moduleId) {
        console.warn('id внутри пакета (' + pack.id + ') не совпадает с реестром (' + moduleId + ')');
      }

      R.packs[moduleId] = pack;
      delete R._loading[moduleId];
      return pack;
    })();

    R._loading[moduleId].catch(() => { delete R._loading[moduleId]; });
    return R._loading[moduleId];
  };

  /* ---------- импорт файлом ---------- */

  /**
   * Принять модуль из файла: проверить, положить в localStorage,
   * подмешать в каталог.
   */
  R.importModule = function (text) {
    let pack;
    try {
      pack = JSON.parse(text);
    } catch (e) {
      throw new Error('Файл не является корректным JSON: ' + e.message);
    }

    const rep = MLP.validator.validateModule(pack);
    if (!rep.ok()) {
      const err = new Error('Модуль не прошёл проверку');
      err.report = rep;
      throw err;
    }

    const map = readImported();
    map[pack.id] = pack;
    if (!writeImported(map)) throw new Error('Не удалось сохранить модуль в браузере');

    R.packs[pack.id] = pack;
    const idx = R.catalog.findIndex(m => m.id === pack.id);
    const entry = {
      id: pack.id,
      title: pack.title,
      branch: pack.branch || '?',
      track: pack.track || 'base',
      status: 'ready',
      description: pack.description || '',
      sources: pack.sources || [],
      source: 'imported'
    };
    if (idx >= 0) R.catalog[idx] = entry; else R.catalog.push(entry);

    return { pack, report: rep };
  };

  R.removeImported = function (moduleId) {
    const map = readImported();
    if (!map[moduleId]) return false;
    delete map[moduleId];
    writeImported(map);
    delete R.packs[moduleId];
    R.catalog = R.catalog.filter(m => !(m.id === moduleId && m.source === 'imported'));
    return true;
  };

  /* ---------- обход дерева ---------- */

  R.lessonIds = function (moduleId) {
    const pack = R.packs[moduleId];
    if (!pack) return [];
    const out = [];
    pack.sections.forEach(s => s.lessons.forEach(l => out.push(l.id)));
    return out;
  };

  R.findLesson = function (moduleId, lessonId) {
    const pack = R.packs[moduleId];
    if (!pack) return null;
    for (const s of pack.sections) {
      for (const l of s.lessons) {
        if (l.id === lessonId) return { lesson: l, section: s, pack };
      }
    }
    return null;
  };

  /** Соседний урок внутри модуля: dir = +1 вперёд, -1 назад. */
  R.neighbour = function (moduleId, lessonId, dir) {
    const ids = R.lessonIds(moduleId);
    const i = ids.indexOf(lessonId);
    if (i < 0) return null;
    const j = i + dir;
    return (j >= 0 && j < ids.length) ? ids[j] : null;
  };

  R.branchTitle = function (id) {
    const b = R.branches.find(x => x.id === id);
    return b ? b.title : 'Прочее';
  };

  R.branchColor = function (id) {
    const b = R.branches.find(x => x.id === id);
    return (b && b.color) || '#8f8f99';
  };

  /** Плоский список всех уроков всех ЗАГРУЖЕННЫХ модулей — для поиска. */
  R.searchLessons = function (query) {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const out = [];
    Object.keys(R.packs).forEach(mid => {
      const pack = R.packs[mid];
      pack.sections.forEach(s => s.lessons.forEach(l => {
        const hay = (l.title + ' ' + (l.objectives || []).join(' ')).toLowerCase();
        if (hay.indexOf(q) !== -1) {
          out.push({ moduleId: mid, moduleTitle: pack.title, sectionTitle: s.title, lesson: l });
        }
      }));
    });
    return out;
  };

  MLP.registry = R;
})(window.MLP);
