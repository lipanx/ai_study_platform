#!/usr/bin/env python3
"""
Офлайн-проверка учебных модулей.

Зачем: автор модуля (человек или агент) должен убедиться, что работа
пригодна, не открывая браузер. Здесь те же правила, что в js/validator.js,
плюс проверки объёма и полноты, которых в рантайме нет.

    python tools/validate.py                          все модули
    python tools/validate.py data/modules/a04.json    один файл
    python tools/validate.py --registry               связность реестра
    python tools/validate.py --stats                  только сводка

Код возврата: 0 — ошибок нет, 1 — есть.

ВАЖНО: авторитетная проверка — валидатор в браузере (js/validator.js).
Этот скрипт умышленно строже: он ещё и ругается на слишком короткую теорию,
отсутствие Robotics Insight и прочие вещи, которые формально не ломают
загрузку, но означают, что урок недоделан. Правила держать синхронно.
"""

import json
import os
import re
import sys
import html
import argparse
import subprocess
import tempfile

for _s in ('stdout', 'stderr'):
    try:
        getattr(sys, _s).reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
import _course  # noqa: E402

# Значения по умолчанию (курс "по умолчанию" = data/, как раньше). main()
# может пересчитать их под --course/--course-root до разбора файлов.
DATA_DIR = os.path.join(ROOT, 'data')
MODULES_DIR = os.path.join(DATA_DIR, 'modules')
SOURCES_DIR = os.path.join(DATA_DIR, 'sources')
REGISTRY = os.path.join(DATA_DIR, 'registry.json')
PLOTS_JS = os.path.join(ROOT, 'js', 'plots.js')

FORMAT_VERSION = 1

THEORY_TYPES = {'text', 'formula', 'definition', 'theorem', 'note', 'warn',
                'robotics', 'listing', 'deep', 'heading'}
TASK_KINDS = {'numeric', 'code', 'written', 'local'}
TRACKS = {'base', 'full'}
LEVELS = {'core', 'deep'}

# Норма объёма теории на урок: ~15 минут чтения по-русски.
WORDS_MIN, WORDS_MAX = 1200, 3200

# Минимумы, ниже которых урок считается недоделанным.
MIN_OBJECTIVES = 3
MIN_QUIZ = 5
MIN_PROBLEMS = 3
MIN_REFS = 2


class Report:
    def __init__(self, name):
        self.name = name
        self.errors = []
        self.warnings = []
        self.stats = {}

    def err(self, path, msg):
        self.errors.append((path, msg))

    def warn(self, path, msg):
        self.warnings.append((path, msg))

    @property
    def ok(self):
        return not self.errors


# ---------------------------------------------------------------- утилиты

def is_str(v):
    return isinstance(v, str) and v.strip() != ''


def is_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def is_arr(v):
    return isinstance(v, list)


def is_obj(v):
    return isinstance(v, dict)


TAG_RE = re.compile(r'<[^>]+>')
TEX_INLINE_RE = re.compile(r'\\\(.*?\\\)|\$[^$]*\$', re.S)


def plain_words(s):
    """Слова в HTML-строке без разметки и без формул."""
    if not isinstance(s, str):
        return 0
    t = TEX_INLINE_RE.sub(' X ', s)
    t = TAG_RE.sub(' ', t)
    t = html.unescape(t)
    return len([w for w in re.split(r'\s+', t) if w.strip()])


def known_builders():
    """Список построителей графиков вытаскиваем прямо из js/plots.js."""
    try:
        with open(PLOTS_JS, encoding='utf-8') as f:
            src = f.read()
    except OSError:
        return set()
    names = set(re.findall(r'builders\.(\w+)\s*=', src))
    names |= set(re.findall(r"register\(\s*['\"](\w+)['\"]", src))
    return names


BUILDERS = known_builders()


def load_whitelist(module_id):
    """
    Белый список разрешённых ссылок для модуля, если он заведён.

    Смысл: валидатор проверяет структуру, но не может знать, существует ли
    §4.7 в книге, которой у него нет. Поэтому список допустимых источников
    и локаторов составляет оркестратор заранее, а автор урока обязан
    выбирать строго из него. Выдумать ссылку становится физически нельзя.
    """
    if not is_str(module_id):
        return None
    path = os.path.join(SOURCES_DIR, module_id + '.json')
    if not os.path.exists(path):
        return None
    try:
        with open(path, encoding='utf-8') as f:
            data = json.load(f)
    except Exception as e:
        print('  ! белый список %s не читается: %s' % (path, e), file=sys.stderr)
        return None
    wl = {}
    for entry in data.get('allowed', []):
        if is_obj(entry) and is_str(entry.get('source')):
            wl[entry['source']] = set(entry.get('locators') or [])
    return wl or None


# ---------------------------------------------------------------- блоки

def check_theory_block(b, path, r, depth=0):
    if not is_obj(b):
        r.err(path, 'блок теории должен быть объектом')
        return 0

    t = b.get('type')
    if not is_str(t):
        r.err(path + '.type', 'обязательное поле')
        return 0
    if t not in THEORY_TYPES:
        r.err(path + '.type', 'неизвестный тип "%s". Допустимо: %s' % (t, ', '.join(sorted(THEORY_TYPES))))
        return 0

    words = 0

    if t in ('text', 'note', 'warn', 'robotics', 'definition', 'theorem'):
        if not is_str(b.get('html')) and not is_str(b.get('tex')):
            r.err(path, 'нужно поле html или tex')
        words += plain_words(b.get('html', ''))
    elif t == 'heading':
        if not is_str(b.get('text')):
            r.err(path + '.text', 'обязательное поле')
    elif t == 'formula':
        if not is_str(b.get('tex')):
            r.err(path + '.tex', 'обязательное поле')
        words += plain_words(b.get('caption', ''))
    elif t == 'listing':
        if not is_str(b.get('source')):
            r.err(path + '.source', 'обязательное поле')
        elif not re.search(r'^\s*(import\s|from\s+\w+\s+import\s)', b['source'], re.M) \
                and re.search(r'\bnp\.|\bnumpy\.', b['source']):
            r.warn(path + '.source',
                   'листинг использует np, но не импортирует его. Ученик скопирует '
                   'этот кусок в песочницу и получит NameError. Каждый листинг должен '
                   'запускаться сам по себе')
    elif t == 'deep':
        if depth > 0:
            r.err(path, 'блок deep нельзя вкладывать в deep')
            return 0
        subs = b.get('blocks')
        if not is_arr(subs) or not subs:
            r.err(path + '.blocks', 'нужен непустой массив вложенных блоков')
        else:
            for i, sub in enumerate(subs):
                words += check_theory_block(sub, '%s.blocks[%d]' % (path, i), r, depth + 1)

    return words


def check_visual(v, path, r):
    if not is_obj(v):
        r.err(path, 'должен быть объектом')
        return
    kind = v.get('kind', 'builder')
    if kind not in ('builder', 'spec'):
        r.err(path + '.kind', 'допустимо "builder" или "spec"')
        return

    if kind == 'builder':
        name = v.get('builder')
        if not is_str(name):
            r.err(path + '.builder', 'обязательное поле для kind="builder"')
            return
        if BUILDERS and name not in BUILDERS:
            r.err(path + '.builder',
                  'построителя "%s" нет в js/plots.js. Доступны: %s. '
                  'Новый интерактив требует правки движка — согласуй отдельно'
                  % (name, ', '.join(sorted(BUILDERS))))
        ctrls = v.get('controls')
        if ctrls is not None:
            if not is_arr(ctrls):
                r.err(path + '.controls', 'должен быть массивом')
            else:
                for i, c in enumerate(ctrls):
                    p = '%s.controls[%d]' % (path, i)
                    if not is_obj(c):
                        r.err(p, 'должен быть объектом')
                        continue
                    if not is_str(c.get('id')):
                        r.err(p + '.id', 'обязательное поле')
                    if not is_str(c.get('label')):
                        r.warn(p + '.label', 'без подписи ползунок непонятен')
                    for f in ('min', 'max', 'value'):
                        if not is_num(c.get(f)):
                            r.err(p + '.' + f, 'должно быть числом')
                    if is_num(c.get('min')) and is_num(c.get('max')) and c['min'] >= c['max']:
                        r.err(p, 'min должен быть меньше max')
    else:
        if not is_arr(v.get('data')):
            r.err(path + '.data', 'для kind="spec" нужен массив data в формате Plotly')


def check_practice(p, path, r):
    if not is_obj(p):
        r.err(path, 'должен быть объектом')
        return
    found = False
    for st in ('iDo', 'weDo', 'youDo'):
        s = p.get(st)
        if s is None:
            continue
        found = True
        sp = path + '.' + st
        if not is_obj(s):
            r.err(sp, 'должен быть объектом')
            continue
        if not is_str(s.get('title')):
            r.warn(sp + '.title', 'без заголовка блок выглядит голым')
        if st in ('iDo', 'weDo') and not is_str(s.get('source')):
            r.err(sp + '.source', 'обязательное поле: код в редакторе')
        if st == 'iDo' and not is_str(s.get('explain')):
            r.warn(sp + '.explain', 'блок I Do без построчного разбора теряет смысл')
        if st == 'weDo' and not is_str(s.get('task')):
            r.err(sp + '.task', 'обязательное поле: что именно менять и что наблюдать')
        if st == 'youDo':
            if not is_str(s.get('task')):
                r.err(sp + '.task', 'обязательное поле: формулировка задания')
            if not is_str(s.get('tests')):
                r.err(sp + '.tests', 'обязательное поле: Python-ассерты')
            elif 'assert' not in s['tests']:
                r.err(sp + '.tests', 'в тестах нет ни одного assert')
            elif not re.search(r"assert[^\n]*,\s*['\"]", s['tests']):
                r.warn(sp + '.tests', 'ассерты без текстовых сообщений — ученик не поймёт, что не так')
            if not is_str(s.get('solution')):
                r.warn(sp + '.solution', 'нет эталонного решения')
        if s.get('packages') is not None and not is_arr(s['packages']):
            r.err(sp + '.packages', 'должен быть массивом имён пакетов')
    if is_obj(p.get('local')):
        found = True
    if not found:
        r.warn(path, 'нет ни одного этапа I Do / We Do / You Do / на своей машине')


def check_problems(lst, path, r):
    if not is_arr(lst):
        r.err(path, 'должен быть массивом')
        return
    seen = set()
    for i, p in enumerate(lst):
        pp = '%s[%d]' % (path, i)
        if not is_obj(p):
            r.err(pp, 'должна быть объектом')
            continue
        pid = p.get('id')
        if not is_str(pid):
            r.err(pp + '.id', 'обязательное поле')
        elif pid in seen:
            r.err(pp + '.id', 'повторяется: ' + pid)
        else:
            seen.add(pid)
        if not is_str(p.get('statement')):
            r.err(pp + '.statement', 'обязательное поле')
        if not is_num(p.get('answer')):
            r.err(pp + '.answer', 'должен быть числом — проверка числовая')
        if p.get('tolerance') is not None and not is_num(p['tolerance']):
            r.err(pp + '.tolerance', 'должно быть числом')
        if p.get('verify') is None:
            r.warn(pp + '.verify', 'нет выражения для независимой перепроверки ответа — '
                                   'запусти с --run, чтобы понять, зачем оно нужно')
        elif not is_str(p['verify']):
            r.err(pp + '.verify', 'должно быть строкой с выражением на Python')
        sol = p.get('solution')
        if not is_arr(sol) or not sol:
            r.warn(pp + '.solution', 'нет пошагового решения')
        elif len(sol) < 2:
            r.warn(pp + '.solution', 'решение в один шаг — это не решение, а ответ')


def check_quiz(lst, path, r):
    if not is_arr(lst):
        r.err(path, 'должен быть массивом')
        return
    if len(lst) < MIN_QUIZ:
        r.warn(path, 'вопросов %d, норма — %d' % (len(lst), MIN_QUIZ))
    for i, q in enumerate(lst):
        qp = '%s[%d]' % (path, i)
        if not is_obj(q):
            r.err(qp, 'должен быть объектом')
            continue
        if not is_str(q.get('q')):
            r.err(qp + '.q', 'обязательное поле')
        opts = q.get('options')
        if not is_arr(opts) or len(opts) < 2:
            r.err(qp + '.options', 'нужно минимум два варианта')
            continue
        if len(opts) < 4:
            r.warn(qp + '.options', 'меньше четырёх вариантов — угадать слишком легко')
        c = q.get('correct')
        if not isinstance(c, int) or isinstance(c, bool) or not (0 <= c < len(opts)):
            r.err(qp + '.correct', 'индекс верного ответа вне диапазона 0..%d' % (len(opts) - 1))
        if not is_str(q.get('explain')):
            r.warn(qp + '.explain', 'без разбора ошибка ничему не учит')
        if not is_str(q.get('ref')):
            r.warn(qp + '.ref', 'нет отсылки к месту в теории')


def check_tasks(lst, path, r):
    if not is_arr(lst):
        r.err(path, 'должен быть массивом заданий')
        return 0
    if not lst:
        r.warn(path, 'пустой список заданий')
        return 0

    seen = set()
    points = 0
    for i, t in enumerate(lst):
        tp = '%s[%d]' % (path, i)
        if not is_obj(t):
            r.err(tp, 'задание должно быть объектом')
            continue

        tid = t.get('id')
        if not is_str(tid):
            r.err(tp + '.id', 'обязательное поле')
        elif tid in seen:
            r.err(tp + '.id', 'повторяется: ' + tid)
        else:
            seen.add(tid)

        if not is_str(t.get('statement')):
            r.err(tp + '.statement', 'обязательное поле')

        if t.get('solution') is not None and not is_arr(t['solution']):
            r.err(tp + '.solution', 'массив шагов разбора. Эталонная программа — в solutionCode')

        pts = t.get('points', 1)
        if not is_num(pts) or pts <= 0:
            r.err(tp + '.points', 'должно быть положительным числом')
        else:
            points += pts

        kind = t.get('kind', 'numeric')
        if kind not in TASK_KINDS:
            r.err(tp + '.kind', 'допустимо: ' + ', '.join(sorted(TASK_KINDS)))
            continue

        if kind == 'numeric':
            if not is_num(t.get('answer')):
                r.err(tp + '.answer', 'для kind="numeric" нужен числовой ответ')
            if t.get('tolerance') is not None and not is_num(t['tolerance']):
                r.err(tp + '.tolerance', 'должно быть числом')
            if t.get('verify') is None:
                r.warn(tp + '.verify', 'нет выражения для независимой перепроверки ответа')
            elif not is_str(t['verify']):
                r.err(tp + '.verify', 'должно быть строкой с выражением на Python')
        elif kind == 'code':
            if not is_str(t.get('tests')):
                r.err(tp + '.tests', 'для kind="code" нужны Python-ассерты')
            elif 'assert' not in t['tests']:
                r.err(tp + '.tests', 'в тестах нет ни одного assert')
            if not is_str(t.get('starter')):
                r.warn(tp + '.starter', 'нет заготовки — редактор будет пустым')
            if not is_str(t.get('solutionCode')):
                r.warn(tp + '.solutionCode', 'нет эталонного кода')
            if t.get('packages') is not None and not is_arr(t['packages']):
                r.err(tp + '.packages', 'должен быть массивом имён пакетов')
        elif kind == 'written':
            if not is_str(t.get('reference')):
                r.err(tp + '.reference', 'для kind="written" нужен эталонный ответ')
            crit = t.get('criteria')
            if not is_arr(crit) or not crit:
                r.warn(tp + '.criteria', 'без критериев самопроверка превращается в угадайку')
        elif kind == 'local':
            if not is_arr(t.get('steps')) or not t['steps']:
                r.err(tp + '.steps', 'для kind="local" нужен пошаговый список действий')
            if not is_str(t.get('expect')):
                r.err(tp + '.expect', 'нужно показать, что должно получиться — иначе сверяться не с чем')

    return points


def check_homework(hw, path, r):
    if not is_obj(hw):
        r.err(path, 'должно быть объектом')
        return 0
    if not is_str(hw.get('title')):
        r.warn(path + '.title', 'нет заголовка домашнего задания')
    if hw.get('deadlineDays') is not None and not is_num(hw['deadlineDays']):
        r.err(path + '.deadlineDays', 'должно быть числом дней')
    tasks = hw.get('tasks')
    pts = check_tasks(tasks, path + '.tasks', r)
    if is_arr(tasks):
        kinds = {t.get('kind', 'numeric') for t in tasks if is_obj(t)}
        if len(tasks) >= 3 and len(kinds) < 2:
            r.warn(path + '.tasks', 'все задания одного вида — стоит смешать числовые, код и развёрнутые')
    return pts


def check_exam(ex, path, r):
    if not is_obj(ex):
        r.err(path, 'должна быть объектом')
        return
    if not is_str(ex.get('title')):
        r.warn(path + '.title', 'нет названия контрольной')
    pr = ex.get('passRatio')
    if pr is not None and (not is_num(pr) or not (0 < pr <= 1)):
        r.err(path + '.passRatio', 'доля для зачёта, число в диапазоне (0, 1]')
    tasks = ex.get('tasks')
    if not is_arr(tasks) or not tasks:
        r.err(path + '.tasks', 'в контрольной должно быть хотя бы одно задание')
        return
    if len(tasks) < 4:
        r.warn(path + '.tasks', 'меньше четырёх заданий — для контрольной по модулю маловато')
    check_tasks(tasks, path + '.tasks', r)


# ---------------------------------------------------------------- урок

def check_lesson(l, path, r, ids, index, lesson_stats, whitelist=None):
    if not is_obj(l):
        r.err(path, 'урок должен быть объектом')
        return

    lid = l.get('id')
    if not is_str(lid):
        r.err(path + '.id', 'обязательное поле')
    elif lid in ids:
        r.err(path + '.id', 'идентификатор урока повторяется: ' + lid)
    else:
        ids.add(lid)

    if not is_str(l.get('title')):
        r.err(path + '.title', 'обязательное поле')

    if l.get('level') is not None and l['level'] not in LEVELS:
        r.err(path + '.level', 'допустимо: ' + ', '.join(sorted(LEVELS)))
    if l.get('durationMin') is not None and not is_num(l['durationMin']):
        r.err(path + '.durationMin', 'должно быть числом минут')

    objs = l.get('objectives')
    if objs is None or not is_arr(objs):
        r.err(path + '.objectives', 'должен быть массивом строк')
    elif len(objs) < MIN_OBJECTIVES:
        r.warn(path + '.objectives', 'целей %d, норма — не меньше %d' % (len(objs), MIN_OBJECTIVES))

    words = 0
    has_robotics = False
    has_deep = False
    theory = l.get('theory')
    if not is_arr(theory) or not theory:
        r.err(path + '.theory', 'нужен непустой массив блоков теории')
    else:
        for i, b in enumerate(theory):
            words += check_theory_block(b, '%s.theory[%d]' % (path, i), r)
            if is_obj(b):
                if b.get('type') == 'robotics':
                    has_robotics = True
                if b.get('type') == 'deep':
                    has_deep = True

        if words < WORDS_MIN:
            r.warn(path + '.theory',
                   'слов %d — мало для академического часа (норма %d–%d). Урок недописан?'
                   % (words, WORDS_MIN, WORDS_MAX))
        elif words > WORDS_MAX:
            r.warn(path + '.theory',
                   'слов %d — больше нормы %d–%d. Стоит разбить на два урока'
                   % (words, WORDS_MIN, WORDS_MAX))

        if not has_deep:
            r.warn(path + '.theory',
                   'нет ни одного блока deep. По договорённости у каждой темы должно быть '
                   'углублённое продолжение с доказательством')

    if l.get('visual') is not None:
        check_visual(l['visual'], path + '.visual', r)
    else:
        r.warn(path + '.visual', 'урок без визуализации')

    if l.get('practice') is not None:
        check_practice(l['practice'], path + '.practice', r)
    else:
        r.warn(path + '.practice', 'урок без практики')

    # Этап «на своей машине» — для того, что в браузере не запускается.
    loc = (l.get('practice') or {}).get('local') if is_obj(l.get('practice')) else None
    if is_obj(loc):
        if not is_arr(loc.get('steps')) or not loc['steps']:
            r.err(path + '.practice.local.steps', 'нужен пошаговый список действий')
        if not is_str(loc.get('expect')):
            r.err(path + '.practice.local.expect', 'нужно показать, что должно получиться')

    probs = l.get('problems')
    if probs is None:
        r.warn(path + '.problems', 'нет задач «посчитай руками»')
    else:
        check_problems(probs, path + '.problems', r)
        if is_arr(probs) and len(probs) < MIN_PROBLEMS:
            r.warn(path + '.problems', 'задач %d, норма — не меньше %d' % (len(probs), MIN_PROBLEMS))

    if l.get('quiz') is None:
        r.err(path + '.quiz', 'без теста урок нельзя засчитать пройденным')
    else:
        check_quiz(l['quiz'], path + '.quiz', r)

    hw_points = 0
    if l.get('homework') is not None:
        hw_points = check_homework(l['homework'], path + '.homework', r)
    else:
        r.warn(path + '.homework', 'нет домашнего задания')

    if l.get('summary') is None:
        r.warn(path + '.summary', 'нет конспекта')
    elif is_obj(l['summary']):
        s = l['summary']
        if s.get('points') is not None and not is_arr(s['points']):
            r.err(path + '.summary.points', 'должен быть массивом строк')
        cards = s.get('cards')
        if cards is not None:
            if not is_arr(cards):
                r.err(path + '.summary.cards', 'должен быть массивом')
            else:
                for i, c in enumerate(cards):
                    if not is_obj(c) or not is_str(c.get('tex')):
                        r.err('%s.summary.cards[%d].tex' % (path, i), 'обязательное поле')
    else:
        r.err(path + '.summary', 'должен быть объектом')

    refs = l.get('refs')
    if not is_arr(refs) or not refs:
        r.err(path + '.refs', 'урок без ссылок на учебники не принимается')
    else:
        if len(refs) < MIN_REFS:
            r.warn(path + '.refs', 'ссылок %d, норма — не меньше %d' % (len(refs), MIN_REFS))
        for i, ref in enumerate(refs):
            rp = '%s.refs[%d]' % (path, i)
            if not is_obj(ref):
                r.err(rp, 'должен быть объектом')
                continue
            src = ref.get('source')
            if not is_str(src):
                r.err(rp + '.source', 'обязательное поле: название учебника')
            loc = ref.get('locator')
            if not is_str(loc):
                r.warn(rp + '.locator', 'нет раздела или номера уравнения')
            elif re.search(r'\bстр\.?\s*\d|\bс\.\s*\d|\bp\.\s*\d|\bpage\s*\d', loc, re.I):
                r.err(rp + '.locator',
                      'номера страниц запрещены: они разъезжаются между изданиями. '
                      'Пиши раздел или номер уравнения, например «§2.5 Norms»')

            # Белый список: ссылку нельзя выдумать, только выбрать из готовых.
            if whitelist is not None and is_str(src):
                if src not in whitelist:
                    r.err(rp + '.source',
                          'источника нет в белом списке data/sources/. Разрешены: %s'
                          % '; '.join(sorted(whitelist)))
                elif whitelist[src] and is_str(loc) and loc not in whitelist[src]:
                    r.err(rp + '.locator',
                          'локатора «%s» нет в белом списке для этого источника. Разрешены: %s'
                          % (loc, '; '.join(sorted(whitelist[src]))))

    if l.get('tutor') is None:
        r.warn(path + '.tutor', 'нет контекста для сократического наставника')

    lesson_stats.append({
        'index': index,
        'id': lid,
        'title': l.get('title', '?'),
        'words': words,
        'robotics': has_robotics,
        'deep': has_deep,
        'problems': len(probs) if is_arr(probs) else 0,
        'quiz': len(l['quiz']) if is_arr(l.get('quiz')) else 0,
        'hwPoints': hw_points,
    })


# ---------------------------------------------------------------- модуль

def is_fragment(obj):
    """Кусок работы одного агента: ровно один урок, без обвязки модуля."""
    return is_obj(obj) and is_obj(obj.get('lesson')) and 'sections' not in obj


def wrap_fragment(frag):
    """
    Обернуть поурочный кусок в синтетический модуль, чтобы прогнать через
    те же проверки, что и целый модуль. Обвязка берётся из скелета модуля,
    если он есть, иначе ставится заглушка.
    """
    mid = frag.get('moduleId') or '<unknown>'
    skeleton = None
    for cand in (os.path.join(MODULES_DIR, mid + '.json'),
                 os.path.join(MODULES_DIR, '_wip', mid + '--module.json')):
        if os.path.exists(cand):
            try:
                with open(cand, encoding='utf-8') as f:
                    skeleton = json.load(f)
                break
            except Exception:
                pass

    mod = {
        'formatVersion': FORMAT_VERSION,
        'id': mid,
        'title': (skeleton or {}).get('title', 'фрагмент'),
        'branch': (skeleton or {}).get('branch', 'A'),
        'track': (skeleton or {}).get('track', 'base'),
        'sources': (skeleton or {}).get('sources', [{'title': 'заглушка'}]),
        'sections': [{
            'id': frag.get('sectionId', 's1'),
            'title': frag.get('sectionTitle', 'Раздел'),
            'lessons': [frag['lesson']],
        }],
        '_fragment': True,
        '_lessonIndex': frag.get('lessonIndex'),
        '_hasSkeleton': skeleton is not None,
    }
    if is_obj(skeleton) and is_obj(skeleton.get('exam')):
        mod['exam'] = skeleton['exam']
    return mod


def validate_module(mod, name):
    r = Report(name)

    if not is_obj(mod):
        r.err('', 'пакет должен быть объектом JSON')
        return r

    fragment = bool(mod.get('_fragment'))
    if fragment and not mod.get('_hasSkeleton'):
        r.warn('', 'скелет модуля не найден: обвязка и белый список подставлены заглушкой. '
                   'Положи data/modules/_wip/%s--module.json' % mod.get('id'))

    if mod.get('formatVersion') != FORMAT_VERSION:
        r.err('formatVersion', 'ожидается %d, получено %r' % (FORMAT_VERSION, mod.get('formatVersion')))
    if not is_str(mod.get('id')):
        r.err('id', 'обязательное поле')
    if not is_str(mod.get('title')):
        r.err('title', 'обязательное поле')
    if not is_str(mod.get('branch')):
        r.warn('branch', 'модуль не привязан к ветке')
    if mod.get('track') is not None and mod['track'] not in TRACKS:
        r.err('track', 'допустимо: ' + ', '.join(sorted(TRACKS)))

    srcs = mod.get('sources')
    if not is_arr(srcs) or not srcs:
        r.err('sources', 'не указаны учебники модуля')
    else:
        for i, s in enumerate(srcs):
            if not is_obj(s) or not is_str(s.get('title')):
                r.err('sources[%d].title' % i, 'обязательное поле')

    if mod.get('prerequisites') is not None and not is_arr(mod['prerequisites']):
        r.err('prerequisites', 'должен быть массивом идентификаторов модулей')

    if mod.get('exam') is not None:
        if not fragment:
            check_exam(mod['exam'], 'exam', r)
    elif not fragment:
        r.warn('exam', 'у модуля нет контрольной работы')

    sections = mod.get('sections')
    if not is_arr(sections) or not sections:
        r.err('sections', 'нужен непустой массив разделов')
        return r

    ids, sect_ids = set(), set()
    lesson_stats = []
    index = 0
    whitelist = load_whitelist(mod.get('id'))
    if whitelist is None:
        r.warn('refs', 'для модуля нет белого списка ссылок в data/sources/%s.json — '
                       'проверить, что разделы учебников существуют, никак нельзя'
                       % (mod.get('id') or '<id>'))

    for i, s in enumerate(sections):
        sp = 'sections[%d]' % i
        if not is_obj(s):
            r.err(sp, 'раздел должен быть объектом')
            continue
        sid = s.get('id')
        if not is_str(sid):
            r.err(sp + '.id', 'обязательное поле')
        elif sid in sect_ids:
            r.err(sp + '.id', 'идентификатор раздела повторяется: ' + sid)
        else:
            sect_ids.add(sid)
        if not is_str(s.get('title')):
            r.err(sp + '.title', 'обязательное поле')
        lessons = s.get('lessons')
        if not is_arr(lessons):
            r.err(sp + '.lessons', 'должен быть массивом уроков')
            continue
        if not lessons:
            r.warn(sp + '.lessons', 'раздел без уроков')
        for j, l in enumerate(lessons):
            index += 1
            check_lesson(l, '%s.lessons[%d]' % (sp, j), r, ids, index, lesson_stats, whitelist)

    if not lesson_stats:
        r.err('sections', 'в модуле нет ни одного урока')
        return r

    # У поурочного куска настоящий номер урока приходит извне.
    if fragment and is_num(mod.get('_lessonIndex')):
        idx = int(mod['_lessonIndex'])
        lesson_stats[0]['index'] = idx
        want = (idx % 3 == 0)
        if want and not lesson_stats[0]['robotics']:
            r.err('robotics', 'урок №%d — каждый третий обязан нести блок Robotics Insight' % idx)
        if not want and lesson_stats[0]['robotics']:
            r.warn('robotics', 'урок №%d не третий по счёту, а блок robotics есть. '
                               'Не ошибка, но проверь задание' % idx)
    elif fragment:
        r.warn('_lessonIndex', 'не указан номер урока в модуле — ритм Robotics Insight не проверить')

    # Robotics Insight — в конце каждого третьего урока.
    # В коротких модулях ритм проверять бессмысленно, требуем просто наличие.
    if not fragment and len(lesson_stats) >= 3:
        for st in lesson_stats:
            want = (st['index'] % 3 == 0)
            if want and not st['robotics']:
                r.warn('урок %d (%s)' % (st['index'], st['id']),
                       'каждый третий урок должен нести блок robotics — здесь его нет')
            if not want and st['robotics']:
                r.warn('урок %d (%s)' % (st['index'], st['id']),
                       'блок robotics вне ритма 3/6/9. Не ошибка, но проверь замысел')
    elif not fragment and not any(st['robotics'] for st in lesson_stats):
        r.warn('robotics', 'в модуле нет ни одного блока Robotics Insight')

    r.stats = {
        'lessons': len(lesson_stats),
        'words': sum(s['words'] for s in lesson_stats),
        'avgWords': round(sum(s['words'] for s in lesson_stats) / len(lesson_stats)),
        'problems': sum(s['problems'] for s in lesson_stats),
        'quiz': sum(s['quiz'] for s in lesson_stats),
        'hwPoints': sum(s['hwPoints'] for s in lesson_stats),
        'robotics': sum(1 for s in lesson_stats if s['robotics']),
        'deep': sum(1 for s in lesson_stats if s['deep']),
        'exam': len(mod['exam']['tasks']) if is_obj(mod.get('exam')) and is_arr(mod['exam'].get('tasks')) else 0,
        'perLesson': lesson_stats,
    }
    return r


# ---------------------------------------------------------------- исполнение

RUNNER = r'''
import json, sys, io, contextlib

payload = json.load(open(sys.argv[1], encoding='utf-8'))
results = []

try:
    import numpy as np
except Exception as e:
    print(json.dumps({'fatal': 'numpy недоступен: %s' % e}))
    sys.exit(0)

for item in payload:
    res = {'id': item['id'], 'kind': item['kind']}
    buf = io.StringIO()
    try:
        if item['kind'] == 'verify':
            ns = {'np': np, 'numpy': np}
            with contextlib.redirect_stdout(buf):
                value = eval(item['expr'], ns)
            value = float(value)
            expected = float(item['expected'])
            tol = float(item.get('tolerance') or 1e-9)
            ok = abs(value - expected) <= tol + tol * abs(expected)
            res['ok'] = ok
            res['value'] = value
            if not ok:
                res['err'] = 'verify дал %r, а в answer записано %r' % (value, expected)
        else:
            ns = {'__name__': '__main__'}
            with contextlib.redirect_stdout(buf):
                exec(compile(item['code'], item['id'], 'exec'), ns)
            res['ok'] = True
    except AssertionError as e:
        res['ok'] = False
        res['err'] = 'ассерт не прошёл на эталонном решении: %s' % (str(e) or '(без сообщения)')
    except BaseException as e:
        # Именно BaseException: sys.exit() в коде урока бросает SystemExit,
        # который не наследуется от Exception и молча убивал бы весь прогон.
        res['ok'] = False
        res['err'] = '%s: %s' % (type(e).__name__, e)
    results.append(res)

print(json.dumps(results, ensure_ascii=False))
'''


def collect_runnables(mod):
    """Всё, что можно проверить настоящим исполнением."""
    items = []

    def add_code(ident, body, tests):
        if not is_str(body) or not is_str(tests):
            return
        items.append({'id': ident, 'kind': 'assert', 'code': body + '\n\n' + tests})

    def add_verify(ident, task):
        if task.get('verify') is None:
            return
        if not is_num(task.get('answer')):
            return
        items.append({
            'id': ident, 'kind': 'verify',
            'expr': task['verify'],
            'expected': task['answer'],
            'tolerance': task.get('tolerance'),
        })

    def walk_tasks(lst, prefix):
        if not is_arr(lst):
            return
        for t in lst:
            if not is_obj(t) or not is_str(t.get('id')):
                continue
            ident = prefix + '/' + t['id']
            kind = t.get('kind', 'numeric')
            if kind == 'code':
                add_code(ident, t.get('solutionCode'), t.get('tests'))
            elif kind == 'numeric':
                add_verify(ident, t)

    if is_obj(mod.get('exam')):
        walk_tasks(mod['exam'].get('tasks'), 'exam')

    for s in mod.get('sections', []):
        if not is_obj(s):
            continue
        for l in s.get('lessons', []):
            if not is_obj(l) or not is_str(l.get('id')):
                continue
            lid = l['id']

            pr = l.get('practice')
            if is_obj(pr) and is_obj(pr.get('youDo')):
                add_code(lid + '/youDo', pr['youDo'].get('solution'), pr['youDo'].get('tests'))

            if is_obj(l.get('homework')):
                walk_tasks(l['homework'].get('tasks'), lid + '/hw')

            for p in (l.get('problems') or []):
                if is_obj(p) and is_str(p.get('id')):
                    add_verify(lid + '/problem/' + p['id'], p)

            # Листинги теории: гоняем только самодостаточные, с импортом.
            for i, b in enumerate(l.get('theory') or []):
                if is_obj(b) and b.get('type') == 'listing' and is_str(b.get('source')):
                    if re.search(r'^\s*import\s', b['source'], re.M):
                        items.append({'id': '%s/listing[%d]' % (lid, i),
                                      'kind': 'listing', 'code': b['source']})

    return items


def run_checks(items, timeout=180):
    """Выполнить собранные проверки в отдельном процессе."""
    if not items:
        return [], None
    fd, path = tempfile.mkstemp(suffix='.json', text=True)
    os.close(fd)
    try:
        with open(path, 'w', encoding='utf-8') as f:
            json.dump(items, f, ensure_ascii=False)
        # Отчёт дочернего процесса читаем как utf-8, значит и писать он обязан
        # в utf-8. По умолчанию на Windows он взял бы кодировку консоли (cp1251
        # или cp1252) и сломался бы на первом же русском тексте ассерта —
        # то есть ровно тогда, когда есть что сообщить.
        child_env = dict(os.environ)
        child_env['PYTHONIOENCODING'] = 'utf-8'
        proc = subprocess.run(
            [sys.executable, '-c', RUNNER, path],
            capture_output=True, text=True, encoding='utf-8', timeout=timeout,
            env=child_env)
    except subprocess.TimeoutExpired:
        return [], 'проверка не уложилась в %d с — где-то бесконечный цикл?' % timeout
    except Exception as e:
        return [], 'не удалось запустить проверку: %s' % e
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass

    out = (proc.stdout or '').strip()
    if not out:
        return [], ('проверка ничего не вернула (код выхода %s). stderr: %s'
                    % (proc.returncode, (proc.stderr or '(пусто)')[:400]))
    # Код урока печатает что угодно; наш отчёт — последняя строка,
    # но подстрахуемся и поищем последнюю строку, которая разбирается как JSON.
    data = None
    for line in reversed(out.splitlines()):
        line = line.strip()
        if not line or line[0] not in '[{':
            continue
        try:
            data = json.loads(line)
            break
        except json.JSONDecodeError:
            continue
    if data is None:
        return [], 'проверка не вернула разбираемый JSON. Последнее, что напечатано: ' + out[-400:]
    if isinstance(data, dict) and 'fatal' in data:
        return [], data['fatal']
    return data, None


def apply_run_results(r, results, fatal):
    if fatal:
        r.warn('--run', fatal + '. Исполняемая проверка пропущена')
        return
    for res in results:
        if res.get('ok'):
            continue
        where = res['id']
        if res['kind'] == 'listing':
            r.warn('листинг ' + where, 'код из теории падает: ' + res.get('err', ''))
        elif res['kind'] == 'verify':
            r.err('задача ' + where, res.get('err', 'verify не сошёлся с answer'))
        else:
            r.err('код ' + where, res.get('err', 'проверка не прошла'))
    r.stats['ran'] = len(results)
    r.stats['ranFailed'] = sum(1 for x in results if not x.get('ok'))


# ---------------------------------------------------------------- реестр

def validate_registry():
    r = Report('registry.json')
    try:
        with open(REGISTRY, encoding='utf-8') as f:
            reg = json.load(f)
    except OSError as e:
        r.err('', 'не открывается: %s' % e)
        return r
    except json.JSONDecodeError as e:
        r.err('', 'некорректный JSON: %s' % e)
        return r

    branches = {b['id'] for b in reg.get('branches', []) if is_obj(b) and is_str(b.get('id'))}
    if not branches:
        r.err('branches', 'не объявлено ни одной ветки')

    mods = reg.get('modules')
    if not is_arr(mods):
        r.err('modules', 'должен быть массивом')
        return r

    seen = set()
    ready = 0
    for i, m in enumerate(mods):
        p = 'modules[%d]' % i
        if not is_obj(m):
            r.err(p, 'должен быть объектом')
            continue
        mid = m.get('id')
        if not is_str(mid):
            r.err(p + '.id', 'обязательное поле')
            continue
        if mid in seen:
            r.err(p + '.id', 'повторяется: ' + mid)
        seen.add(mid)

        if not is_str(m.get('title')):
            r.err(p + '.title', 'обязательное поле')
        if m.get('branch') not in branches:
            r.err(p + '.branch', 'ветка "%s" не объявлена' % m.get('branch'))
        if m.get('track') not in TRACKS:
            r.err(p + '.track', 'допустимо: ' + ', '.join(sorted(TRACKS)))
        if not is_num(m.get('estLessons')):
            r.warn(p + '.estLessons', 'нет оценки числа уроков — расписание не сможет дать прогноз')
        if not is_arr(m.get('sources')) or not m['sources']:
            r.warn(p + '.sources', 'не указаны учебники')

        status = m.get('status')
        if status == 'ready':
            ready += 1
            f = m.get('file')
            if not is_str(f):
                r.err(p + '.file', 'у готового модуля обязан быть файл')
            else:
                course_dir = os.path.dirname(MODULES_DIR)
                full = os.path.join(course_dir, f.replace('modules/', 'modules' + os.sep))
                if not os.path.exists(full):
                    r.err(p + '.file', 'файл не найден: ' + f)
                else:
                    try:
                        with open(full, encoding='utf-8') as fh:
                            pack = json.load(fh)
                        if pack.get('id') != mid:
                            r.err(p + '.file', 'id внутри пакета "%s" не совпадает с реестром "%s"'
                                  % (pack.get('id'), mid))
                    except Exception as e:
                        r.err(p + '.file', 'не читается: %s' % e)
        elif status not in ('planned', 'wip'):
            r.err(p + '.status', 'допустимо: ready, wip, planned')

    r.stats = {
        'modules': len(mods),
        'ready': ready,
        'planned': len(mods) - ready,
        'estLessons': sum(m.get('estLessons', 0) for m in mods if is_obj(m)),
        'byBranch': {b: sum(1 for m in mods if is_obj(m) and m.get('branch') == b) for b in sorted(branches)},
    }
    return r


# ---------------------------------------------------------------- вывод

def print_report(r, show_stats=True, quiet_ok=False):
    ok = r.ok and not r.warnings
    if quiet_ok and ok:
        return

    mark = 'OK  ' if r.ok else 'FAIL'
    print('\n%s  %s' % (mark, r.name))
    print('-' * 68)

    if r.errors:
        print('  Ошибки (%d):' % len(r.errors))
        for path, msg in r.errors:
            print('    x %s — %s' % (path or '(корень)', msg))
    if r.warnings:
        print('  Замечания (%d):' % len(r.warnings))
        for path, msg in r.warnings:
            print('    ~ %s — %s' % (path or '(корень)', msg))
    if not r.errors and not r.warnings:
        print('  Замечаний нет.')

    if show_stats and r.stats:
        s = r.stats
        if 'lessons' in s:
            print('  Сводка: уроков %d · слов %d (в среднем %d на урок) · задач %d · '
                  'вопросов %d · баллов ДЗ %g · заданий контрольной %d'
                  % (s['lessons'], s['words'], s['avgWords'], s['problems'],
                     s['quiz'], s['hwPoints'], s['exam']))
            print('          блоков «Углублённо» в %d уроках · Robotics Insight в %d'
                  % (s['deep'], s['robotics']))
            if 'ran' in s:
                print('          исполнено проверок: %d, из них провалилось %d'
                      % (s['ran'], s['ranFailed']))
            for st in s['perLesson']:
                flag = ''
                if st['words'] < WORDS_MIN:
                    flag = '  << мало'
                elif st['words'] > WORDS_MAX:
                    flag = '  >> много'
                print('          %2d. %-46s %5d сл.%s'
                      % (st['index'], st['title'][:46], st['words'], flag))
        elif 'modules' in s:
            print('  Сводка: модулей %d (готово %d, в плане %d) · оценка уроков %d'
                  % (s['modules'], s['ready'], s['planned'], s['estLessons']))
            print('          по веткам: ' + ', '.join('%s=%d' % kv for kv in s['byBranch'].items()))


def main():
    ap = argparse.ArgumentParser(description='Проверка учебных модулей платформы')
    ap.add_argument('files', nargs='*', help='файлы модулей; по умолчанию все в data/modules')
    ap.add_argument('--registry', action='store_true', help='проверить только реестр')
    ap.add_argument('--wip', action='store_true',
                    help='проверить поурочные куски в data/modules/_wip')
    ap.add_argument('--stats', action='store_true', help='показать сводку даже когда всё чисто')
    ap.add_argument('--quiet', action='store_true', help='печатать только проблемные модули')
    ap.add_argument('--run', action='store_true',
                    help='исполнить эталонные решения и сверить числовые ответы. '
                         'Запускает код из модуля настоящим Python — применяй только '
                         'к файлам, которым доверяешь')
    _course.add_course_args(ap)
    args = ap.parse_args()

    global MODULES_DIR, SOURCES_DIR, REGISTRY
    course_dir = _course.resolve_root(args, ROOT)
    MODULES_DIR = os.path.join(course_dir, 'modules')
    SOURCES_DIR = os.path.join(course_dir, 'sources')
    REGISTRY = os.path.join(course_dir, 'registry.json')

    reports = []

    if args.registry or (not args.files and not args.wip):
        reports.append(validate_registry())

    if not args.registry:
        if args.files:
            paths = args.files
        elif args.wip:
            wip = os.path.join(MODULES_DIR, '_wip')
            paths = sorted(
                os.path.join(wip, f)
                for f in (os.listdir(wip) if os.path.isdir(wip) else [])
                if f.endswith('.json') and not f.endswith('--module.json')
            )
            if not paths:
                print('\n  В data/modules/_wip нет поурочных кусков.\n')
        else:
            paths = sorted(
                os.path.join(MODULES_DIR, f)
                for f in os.listdir(MODULES_DIR)
                if f.endswith('.json') and not f.startswith('_')
            )
        for p in paths:
            try:
                # На Windows relpath падает, если файл на другом диске.
                name = os.path.relpath(p, ROOT)
            except ValueError:
                name = p
            try:
                with open(p, encoding='utf-8') as f:
                    mod = json.load(f)
            except json.JSONDecodeError as e:
                rep = Report(name)
                rep.err('', 'некорректный JSON: строка %d, столбец %d — %s' % (e.lineno, e.colno, e.msg))
                reports.append(rep)
                continue
            except OSError as e:
                rep = Report(name)
                rep.err('', 'не открывается: %s' % e)
                reports.append(rep)
                continue
            if is_fragment(mod):
                mod = wrap_fragment(mod)
            rep = validate_module(mod, name)
            if args.run:
                results, fatal = run_checks(collect_runnables(mod))
                apply_run_results(rep, results, fatal)
            reports.append(rep)

    for r in reports:
        print_report(r, show_stats=args.stats or not r.ok or bool(r.warnings), quiet_ok=args.quiet)

    errs = sum(len(r.errors) for r in reports)
    warns = sum(len(r.warnings) for r in reports)
    print('\n' + '=' * 68)
    print('  Проверено: %d · ошибок: %d · замечаний: %d' % (len(reports), errs, warns))
    print('=' * 68)
    if errs:
        print('  Модуль с ошибками платформа не загрузит. Исправь и прогони снова.\n')
    elif warns:
        print('  Ошибок нет. Замечания не блокируют загрузку, но обычно означают,\n'
              '  что урок недоделан — прочитай их прежде чем сдавать работу.\n')
    else:
        print('  Всё чисто.\n')

    return 1 if errs else 0


if __name__ == '__main__':
    sys.exit(main())
