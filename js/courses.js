/* ============================================================================
   courses.js — реестр курсов платформы.

   Один и тот же движок (registry.js/curriculum.js/state.js/…) может
   обслуживать несколько независимых курсов. Этот файл знает, какие курсы
   вообще есть (data/courses.json) и какой из них сейчас активен.
   ========================================================================== */

(function (MLP) {
  'use strict';

  const MANIFEST_URL = 'data/courses.json';
  const CURRENT_KEY = 'mlp.course.v1';

  const Courses = {
    manifest: null,
    list: [],          // [{id,title,root,registry,curriculum}]
    _current: null      // id активного курса на время жизни страницы
  };

  Courses.load = async function () {
    let json;
    try {
      const res = await fetch(MANIFEST_URL, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      json = await res.json();
    } catch (e) {
      // Нет манифеста — работаем как раньше, с единственным курсом на data/.
      console.warn('data/courses.json не загрузился, курс один — data/:', e.message);
      Courses.manifest = null;
      Courses.list = [{ id: 'default', title: '', root: 'data',
                         registry: 'data/registry.json', curriculum: 'data/curriculum.json' }];
      return Courses;
    }

    Courses.manifest = json;
    Courses.list = Array.isArray(json.courses) ? json.courses : [];
    return Courses;
  };

  Courses.entry = function (id) {
    return Courses.list.find(c => c.id === id) || null;
  };

  Courses.defaultId = function () {
    return (Courses.manifest && Courses.manifest.default) ||
           (Courses.list[0] && Courses.list[0].id) || 'default';
  };

  /** Курс из hash (если первый сегмент — известный id) → localStorage → умолчание. */
  Courses.resolveFromHash = function () {
    const hash = location.hash.replace(/^#\/?/, '');
    const first = hash.split('/').filter(Boolean)[0];
    if (first && Courses.entry(decodeURIComponent(first))) {
      return decodeURIComponent(first);
    }
    try {
      const saved = localStorage.getItem(CURRENT_KEY);
      if (saved && Courses.entry(saved)) return saved;
    } catch (e) { /* ignore */ }
    return Courses.defaultId();
  };

  Courses.current = function () {
    if (!Courses._current) Courses._current = Courses.resolveFromHash();
    return Courses._current;
  };

  Courses.currentEntry = function () {
    return Courses.entry(Courses.current());
  };

  Courses.setCurrent = function (id) {
    if (!Courses.entry(id)) return false;
    Courses._current = id;
    try { localStorage.setItem(CURRENT_KEY, id); } catch (e) { /* ignore */ }
    return true;
  };

  MLP.courses = Courses;
})(window.MLP);
