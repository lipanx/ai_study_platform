#!/usr/bin/env python3
"""
Сборка модуля из поурочных кусков.

Работа дробится по урокам: каждый агент пишет один урок как отдельный файл
в data/modules/_wip. Этот скрипт собирает из них готовый модуль.

Раскладка:

    data/modules/_wip/<id>--module.json   скелет: обвязка модуля и контрольная
                                          (пишет оркестратор до раздачи заданий)
    data/modules/_wip/<id>--l01.json      урок 1  \\
    data/modules/_wip/<id>--l02.json      урок 2   > пишут агенты
    data/modules/_wip/<id>--l03.json      урок 3  /

Формат куска:

    {
      "moduleId":    "a04-vector-algebra",
      "sectionId":   "s1",
      "lessonIndex": 3,
      "lesson":      { ...полный объект урока... }
    }

Запуск:

    python tools/merge.py a04-vector-algebra
    python tools/merge.py a04-vector-algebra --dry     только показать план
    python tools/merge.py --list                       что вообще лежит в _wip

После сборки обязательно прогнать:

    python tools/validate.py data/modules/<id>.json --run --stats
"""

import json
import os
import sys
import glob
import argparse

for _s in ('stdout', 'stderr'):
    try:
        getattr(sys, _s).reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
import _course  # noqa: E402

MODULES_DIR = os.path.join(ROOT, 'data', 'modules')
WIP_DIR = os.path.join(MODULES_DIR, '_wip')


def fail(msg):
    print('\n  ОШИБКА: %s\n' % msg)
    sys.exit(1)


def read_json(path):
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except json.JSONDecodeError as e:
        fail('%s — некорректный JSON: строка %d, столбец %d, %s'
             % (os.path.basename(path), e.lineno, e.colno, e.msg))
    except OSError as e:
        fail('%s не открывается: %s' % (path, e))


def list_wip():
    if not os.path.isdir(WIP_DIR):
        print('\n  Папки data/modules/_wip нет — собирать нечего.\n')
        return
    files = sorted(glob.glob(os.path.join(WIP_DIR, '*.json')))
    if not files:
        print('\n  В data/modules/_wip пусто.\n')
        return

    groups = {}
    for p in files:
        base = os.path.basename(p)[:-5]
        mid = base.split('--')[0]
        groups.setdefault(mid, []).append(base)

    print('\n  Куски в работе:\n')
    for mid in sorted(groups):
        parts = sorted(groups[mid])
        has_skeleton = any(b.endswith('--module') for b in parts)
        lessons = [b for b in parts if not b.endswith('--module')]
        mark = ' ' if has_skeleton else '!'
        print('  %s %-34s скелет: %s · уроков: %d'
              % (mark, mid, 'есть' if has_skeleton else 'НЕТ', len(lessons)))
        for b in lessons:
            print('        %s' % b)
    print()


def merge(module_id, dry=False):
    skeleton_path = os.path.join(WIP_DIR, module_id + '--module.json')
    if not os.path.exists(skeleton_path):
        fail('нет скелета %s. Его пишет оркестратор до раздачи заданий: '
             'обвязка модуля, источники и контрольная работа.'
             % os.path.relpath(skeleton_path, ROOT))

    skeleton = read_json(skeleton_path)
    if skeleton.get('id') != module_id:
        fail('в скелете id="%s", а собираем "%s"' % (skeleton.get('id'), module_id))

    sections = skeleton.get('sections')
    if not isinstance(sections, list) or not sections:
        fail('в скелете нет разделов: нужен sections со списком разделов и пустыми lessons')

    known_sections = {s['id']: s for s in sections if isinstance(s, dict) and 'id' in s}
    for s in sections:
        s['lessons'] = []

    paths = sorted(glob.glob(os.path.join(WIP_DIR, module_id + '--*.json')))
    paths = [p for p in paths if not p.endswith('--module.json')]
    if not paths:
        fail('нет ни одного урока вида %s--*.json' % module_id)

    fragments = []
    for p in paths:
        frag = read_json(p)
        base = os.path.basename(p)

        if not isinstance(frag.get('lesson'), dict):
            fail('%s — нет объекта lesson' % base)
        if frag.get('moduleId') != module_id:
            fail('%s — moduleId="%s", а собираем "%s"' % (base, frag.get('moduleId'), module_id))

        sid = frag.get('sectionId')
        if sid not in known_sections:
            fail('%s — раздел "%s" не объявлен в скелете. Есть: %s'
                 % (base, sid, ', '.join(sorted(known_sections))))

        idx = frag.get('lessonIndex')
        if not isinstance(idx, int) or isinstance(idx, bool) or idx < 1:
            fail('%s — lessonIndex должен быть целым числом от 1' % base)

        fragments.append({'file': base, 'index': idx, 'sectionId': sid, 'lesson': frag['lesson']})

    fragments.sort(key=lambda f: f['index'])

    # Номера уроков должны идти подряд и не повторяться, иначе где-то потеря.
    seen = {}
    for f in fragments:
        if f['index'] in seen:
            fail('номер урока %d занят дважды: %s и %s'
                 % (f['index'], seen[f['index']], f['file']))
        seen[f['index']] = f['file']

    expected = list(range(1, len(fragments) + 1))
    got = [f['index'] for f in fragments]
    if got != expected:
        missing = sorted(set(expected) - set(got))
        fail('номера уроков идут с пропусками. Есть: %s. Не хватает: %s'
             % (got, missing or 'ничего, но порядок нарушен'))

    lesson_ids = [f['lesson'].get('id') for f in fragments]
    dups = {i for i in lesson_ids if lesson_ids.count(i) > 1}
    if dups:
        fail('идентификаторы уроков повторяются: %s' % ', '.join(sorted(str(d) for d in dups)))

    for f in fragments:
        known_sections[f['sectionId']]['lessons'].append(f['lesson'])

    empty = [s['id'] for s in sections if not s['lessons']]

    print('\n  Модуль: %s — %s' % (module_id, skeleton.get('title', '?')))
    print('  ' + '-' * 62)
    for s in sections:
        print('  Раздел %-6s %s' % (s['id'], s.get('title', '?')))
        for l in s['lessons']:
            print('      %-8s %s' % (l.get('id', '?'), l.get('title', '?')))
    if empty:
        print('\n  Разделы без уроков: %s' % ', '.join(empty))
    exam = skeleton.get('exam')
    print('\n  Контрольная: %s' % ('%d заданий' % len(exam['tasks'])
                                   if isinstance(exam, dict) and isinstance(exam.get('tasks'), list)
                                   else 'НЕТ'))
    print('  Уроков всего: %d' % len(fragments))

    if dry:
        print('\n  Пробный прогон, файл не записан.\n')
        return 0

    out = {k: v for k, v in skeleton.items() if not k.startswith('_')}
    out['sections'] = sections

    target = os.path.join(MODULES_DIR, module_id + '.json')
    if os.path.exists(target):
        backup = target + '.bak'
        with open(target, encoding='utf-8') as src, open(backup, 'w', encoding='utf-8') as dst:
            dst.write(src.read())
        print('\n  Прежняя версия сохранена в %s' % os.path.relpath(backup, ROOT))

    with open(target, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
        f.write('\n')

    print('  Записано: %s' % os.path.relpath(target, ROOT))
    print('\n  Дальше обязательно:')
    print('      python tools/validate.py data/modules/%s.json --run --stats' % module_id)
    print('  и переключить статус модуля на "ready" в data/registry.json\n')
    return 0


def split(module_id):
    """
    Обратная операция: разобрать готовый модуль на поурочные куски.

    Нужна, когда модуль уже начат целиком, а дописывать его будут агенты
    параллельно. Скелет и уроки раскладываются по _wip, дальше работа идёт
    как обычно.
    """
    src = os.path.join(MODULES_DIR, module_id + '.json')
    if not os.path.exists(src):
        fail('нет модуля %s' % os.path.relpath(src, ROOT))

    pack = read_json(src)
    if pack.get('id') != module_id:
        fail('в файле id="%s", а разбираем "%s"' % (pack.get('id'), module_id))

    os.makedirs(WIP_DIR, exist_ok=True)

    skeleton = {k: v for k, v in pack.items() if k != 'sections'}
    skeleton['sections'] = [
        {'id': s.get('id'), 'title': s.get('title'), 'lessons': []}
        for s in pack.get('sections', [])
    ]
    sk_path = os.path.join(WIP_DIR, module_id + '--module.json')
    with open(sk_path, 'w', encoding='utf-8') as f:
        json.dump(skeleton, f, ensure_ascii=False, indent=2)
        f.write('\n')
    print('\n  Скелет: %s' % os.path.relpath(sk_path, ROOT))

    index = 0
    for s in pack.get('sections', []):
        for l in s.get('lessons', []):
            index += 1
            frag = {
                'moduleId': module_id,
                'sectionId': s.get('id'),
                'sectionTitle': s.get('title'),
                'lessonIndex': index,
                'lesson': l,
            }
            name = '%s--%s.json' % (module_id, l.get('id') or ('l%02d' % index))
            path = os.path.join(WIP_DIR, name)
            with open(path, 'w', encoding='utf-8') as f:
                json.dump(frag, f, ensure_ascii=False, indent=2)
                f.write('\n')
            print('  Урок %2d: %s' % (index, os.path.relpath(path, ROOT)))

    print('\n  Разобрано уроков: %d\n' % index)
    return 0


def main():
    ap = argparse.ArgumentParser(description='Сборка модуля из поурочных кусков')
    ap.add_argument('module', nargs='?', help='идентификатор модуля')
    ap.add_argument('--dry', action='store_true', help='показать план, ничего не записывать')
    ap.add_argument('--list', action='store_true', help='показать содержимое _wip')
    ap.add_argument('--split', action='store_true',
                    help='обратная операция: разобрать готовый модуль на куски в _wip')
    _course.add_course_args(ap)
    args = ap.parse_args()

    global MODULES_DIR, WIP_DIR
    course_dir = _course.resolve_root(args, ROOT)
    MODULES_DIR = os.path.join(course_dir, 'modules')
    WIP_DIR = os.path.join(MODULES_DIR, '_wip')

    if args.list or not args.module:
        list_wip()
        return 0
    if args.split:
        return split(args.module)
    return merge(args.module, dry=args.dry)


if __name__ == '__main__':
    sys.exit(main())
