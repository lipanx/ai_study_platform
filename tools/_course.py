#!/usr/bin/env python3
"""
Разрешение корня курса для инструментов (validate/merge/api_author).

По умолчанию (без --course и --course-root) всё указывает туда же, куда и
раньше: <repo>/data. Это гарантирует, что старые команды без флагов работают
байт-в-байт как прежде.

    --course <id>          взять root из data/courses.json по id
    --course-root <path>   явный путь (абсолютный или относительно repo root)
"""

import json
import os


def add_course_args(ap):
    ap.add_argument('--course', default=None,
                     help='id курса из data/courses.json (по умолчанию — текущий курс, data/)')
    ap.add_argument('--course-root', default=None,
                     help='явный путь к корню курса (перекрывает --course)')


def resolve_root(args, script_root):
    """script_root — ROOT, как и раньше вычисленный из __file__ инструмента."""
    if getattr(args, 'course_root', None):
        root = args.course_root
        return root if os.path.isabs(root) else os.path.join(script_root, root)

    course_id = getattr(args, 'course', None)
    if course_id:
        manifest_path = os.path.join(script_root, 'data', 'courses.json')
        with open(manifest_path, encoding='utf-8') as f:
            manifest = json.load(f)
        entry = next((c for c in manifest['courses'] if c['id'] == course_id), None)
        if entry is None:
            raise SystemExit('Курс "%s" не найден в data/courses.json' % course_id)
        root = entry['root']
        return root if os.path.isabs(root) else os.path.join(script_root, root)

    return os.path.join(script_root, 'data')
