#!/usr/bin/env python3
"""
Прогоняет весь код урока и печатает РЕАЛЬНЫЙ вывод рядом с комментариями автора.

Зачем отдельный инструмент. `validate.py --run` проверяет, что код не падает
и что ассерты проходят на эталоне. Но если автор написал в комментарии
`# [2. 6.]`, а печатается `[2. 7.]`, машина этого не заметит: комментарий —
это просто текст. Такую ошибку ловит только человек, и вот ему подмога.

    python tools/echo.py data/modules/_wip/a04--l03.json
    python tools/echo.py data/modules/b01-python-numpy.json --lesson l02

Работает и с поурочными кусками, и с собранными модулями.
"""

import json
import os
import sys
import io
import re
import contextlib
import argparse

for _s in ('stdout', 'stderr'):
    try:
        getattr(sys, _s).reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

BAR = '=' * 72


def collect(lesson):
    """Все исполняемые куски урока в порядке появления."""
    out = []

    for i, b in enumerate(lesson.get('theory') or []):
        if not isinstance(b, dict):
            continue
        if b.get('type') == 'listing' and b.get('source'):
            out.append(('теория[%d] «%s»' % (i, b.get('caption') or ''), b['source']))
        if b.get('type') == 'deep':
            for j, sub in enumerate(b.get('blocks') or []):
                if isinstance(sub, dict) and sub.get('type') == 'listing' and sub.get('source'):
                    out.append(('углублённо[%d].%d «%s»' % (i, j, sub.get('caption') or ''),
                                sub['source']))

    pr = lesson.get('practice') or {}
    for st in ('iDo', 'weDo', 'youDo'):
        s = pr.get(st)
        if not isinstance(s, dict):
            continue
        for f in ('source', 'solution'):
            if s.get(f):
                out.append(('практика.%s.%s' % (st, f), s[f]))

    hw = lesson.get('homework') or {}
    for t in hw.get('tasks') or []:
        if isinstance(t, dict) and t.get('solutionCode'):
            out.append(('дз.%s' % t.get('id'), t['solutionCode']))

    return out


def collect_exam(pack):
    out = []
    ex = pack.get('exam') or {}
    for t in ex.get('tasks') or []:
        if isinstance(t, dict) and t.get('solutionCode'):
            out.append(('контрольная.%s' % t.get('id'), t['solutionCode']))
    return out


# Строки, в которых автор что-то пообещал: комментарий с числом или скобкой.
PROMISE = re.compile(r'#.*?[\[\(\d]')


HAS_IMPORT = re.compile(r'^\s*import\s|^\s*from\s+\w+\s+import\s', re.M)

# Обращения к модулю по псевдониму. Их и надо ловить: код, который вообще
# ничего не импортирует, самодостаточен сам по себе, а вот `np.array(...)`
# без `import numpy as np` даст ученику NameError.
NEEDS_IMPORT = re.compile(r'\b(np|numpy|pd|plt|torch|sp|scipy)\.')


def is_selfcontained(code):
    """
    Правило то же, что в validate.py: листинг несамодостаточен, если он
    обращается к модулю по псевдониму, но нигде его не импортирует.
    Отсутствие import само по себе дефектом не является.
    """
    return bool(HAS_IMPORT.search(code)) or not NEEDS_IMPORT.search(code)


def run_one(name, code, ns):
    """
    ns — общее пространство имён. Листинги теории читаются подряд, как
    повествование, поэтому исполняются накопительно: следующий видит
    переменные предыдущего. Но каждый листинг всё равно должен быть
    самодостаточным — ученик копирует его в песочницу по одному.
    """
    print('\n' + BAR)
    print('### ' + name)
    print(BAR)

    # Листинг может быть и не на Python: в уроках про инструменты это команды
    # оболочки, конфигурационные файлы, вывод терминала. Исполнять их нечем,
    # и сообщать о «падении» такого блока — ложная тревога.
    try:
        compiled = compile(code, name, 'exec')
    except SyntaxError:
        print('~~~ НЕ PYTHON: не разбирается интерпретатором. Похоже на команды')
        print('~~~ оболочки или конфигурацию — исполнение пропущено, сверяй глазами.')
        print('--- ЛИСТИНГ ---')
        print(code)
        return True, True

    standalone = is_selfcontained(code)
    if not standalone:
        print('~~~ НЕ САМОДОСТАТОЧЕН: обращается к модулю, но не импортирует его.')
        print('~~~ Ученик, скопировав этот листинг в песочницу, получит NameError.')
        print('~~~ Исполняю накопительно, но это надо чинить в уроке.')

    buf = io.StringIO()
    crashed = None
    try:
        with contextlib.redirect_stdout(buf):
            exec(compiled, ns)
    except Exception as e:
        crashed = '%s: %s' % (type(e).__name__, e)

    print('--- ЧТО ПЕЧАТАЕТСЯ НА САМОМ ДЕЛЕ ---')
    if crashed:
        print('!!! КОД УПАЛ: ' + crashed)
    out = buf.getvalue()
    print(out if out.strip() else '(ничего не печатает)')

    promises = [ln.strip() for ln in code.split('\n') if PROMISE.search(ln)]
    if promises:
        print('--- ЧТО ОБЕЩАНО В КОММЕНТАРИЯХ ---')
        for ln in promises:
            print('   ' + ln)
    return crashed is None, standalone


def main():
    ap = argparse.ArgumentParser(description='Реальный вывод кода урока против комментариев автора')
    ap.add_argument('file', help='поурочный кусок или собранный модуль')
    ap.add_argument('--lesson', help='id урока, если файл — целый модуль')
    args = ap.parse_args()

    try:
        with open(args.file, encoding='utf-8') as f:
            data = json.load(f)
    except json.JSONDecodeError as e:
        print('Некорректный JSON: строка %d, столбец %d — %s' % (e.lineno, e.colno, e.msg))
        return 1
    except OSError as e:
        print('Не открывается: %s' % e)
        return 1

    try:
        import numpy  # noqa: F401
    except ImportError:
        print('Не установлен numpy — исполнять нечего. pip install numpy')
        return 1

    snippets = []

    if isinstance(data.get('lesson'), dict):
        lesson = data['lesson']
        print('Урок: %s (№%s)' % (lesson.get('title'), data.get('lessonIndex')))
        snippets = collect(lesson)
    elif isinstance(data.get('sections'), list):
        print('Модуль: %s' % data.get('title'))
        found = False
        for s in data['sections']:
            for l in s.get('lessons') or []:
                if args.lesson and l.get('id') != args.lesson:
                    continue
                found = True
                print('\n>>> Урок %s: %s' % (l.get('id'), l.get('title')))
                snippets.extend(collect(l))
        if not args.lesson:
            snippets.extend(collect_exam(data))
        if not found:
            print('Урок "%s" в модуле не найден' % args.lesson)
            return 1
    else:
        print('Не похоже ни на урок, ни на модуль')
        return 1

    if not snippets:
        print('\nИсполняемого кода в уроке нет.')
        return 0

    ok = 0
    fragments = []
    # Теория читается подряд, поэтому один общий словарь на весь урок.
    # Практика и ДЗ — самостоятельные программы, им свой чистый словарь.
    theory_ns = {'__name__': '__main__'}

    for name, code in snippets:
        narrative = name.startswith('теория') or name.startswith('углублённо')
        ns = theory_ns if narrative else {'__name__': '__main__'}
        good, standalone = run_one(name, code, ns)
        if good:
            ok += 1
        if not standalone:
            fragments.append(name)

    print('\n' + BAR)
    print('  Кусков кода: %d, отработало без падения: %d' % (len(snippets), ok))
    if fragments:
        print('  НЕ САМОДОСТАТОЧНЫ (%d): %s' % (len(fragments), ', '.join(fragments)))
        print('  Такой листинг нельзя скопировать в песочницу и запустить.')
    print('  Дальше глазами: сверь каждый блок «на самом деле» с блоком «обещано».')
    print(BAR + '\n')
    return 0 if ok == len(snippets) else 1


if __name__ == '__main__':
    sys.exit(main())
