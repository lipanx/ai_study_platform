#!/usr/bin/env python3
"""
Пайплайн написания урока внешней (дешёвой) моделью через API.

Читает системный промпт из API_AUTHORING.md (между разделителями), подставляет
плейсхолдеры конкретного урока, вызывает модель, сохраняет ответ и прогоняет
через tools/validate.py --run. При ошибках отправляет их текстом обратно
модели и просит прислать исправленный JSON целиком — до --max-retries раз.

Ничего не проверяет содержательно само по себе: вся проверка — тем же
validate.py, что и для уроков, написанных субагентами Claude Code. Приёмку
(echo.py, вычитка математики, сверка белого списка) всё равно делает
оркестратор — это не автоматизируется этим скриптом и не должно.

Ключ и адрес сервиса берутся из .env в корне проекта:
    ROUTERAI_API_KEY=...
    ROUTERAI_BASE_URL=https://routerai.ru/api/v1/chat/completions   (необязательно, есть значение по умолчанию)

Использование:
    python tools/api_author.py \
        --module a03-complex --section s1 --section-title "..." \
        --lesson-index 1 --lessons-total 6 --topic "..." \
        --prev "..." --next "..." --notation "..." --robotics no \
        [--model deepseek/deepseek-v4-flash] [--max-retries 2] [--out путь]
"""

import argparse
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
import urllib.error

for _s in ('stdout', 'stderr'):
    try:
        getattr(sys, _s).reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
import _course  # noqa: E402

ENV_FILE = os.path.join(ROOT, '.env')
PROMPT_FILE = os.path.join(ROOT, 'API_AUTHORING.md')
VALIDATE = os.path.join(ROOT, 'tools', 'validate.py')
DEFAULT_BASE_URL = 'https://routerai.ru/api/v1/chat/completions'
# deepseek-v4-flash писал уроки заметно короче, чем Sonnet-агенты (в среднем
# 1300 слов теории против 2500) — модель послушна по формату, но не
# "разговорчива". qwen3.5-flash дороже по completion в ~1.9 раза (всё ещё
# в пределах разумного), но заметно сильнее в развёрнутой прозе.
DEFAULT_MODEL = 'qwen/qwen3.5-flash-02-23'

START_MARK = '=== ПРОМПТ, ДАЛЕЕ ДОСЛОВНО ==='
END_MARK = '=== КОНЕЦ ПРОМПТА ==='


def load_env():
    env = {}
    if os.path.exists(ENV_FILE):
        for line in open(ENV_FILE, encoding='utf-8'):
            line = line.strip()
            if not line or line.startswith('#') or '=' not in line:
                continue
            k, v = line.split('=', 1)
            env[k.strip()] = v.strip()
    return env


def extract_prompt_template():
    """
    Маркеры ищем как отдельные строки, а не как первое вхождение подстроки:
    во вступлении файла оба маркера упоминаются в кавычках как объяснение
    для человека, и это вхождение идёт раньше настоящего разделителя.
    """
    text = open(PROMPT_FILE, encoding='utf-8').read()
    start_re = re.compile(r'^' + re.escape(START_MARK) + r'\s*$', re.M)
    end_re = re.compile(r'^' + re.escape(END_MARK) + r'\s*$', re.M)
    m1 = start_re.search(text)
    m2 = end_re.search(text)
    if not m1 or not m2:
        raise RuntimeError('Не нашёл разделители промпта в API_AUTHORING.md')
    return text[m1.end():m2.start()].strip()


CODE_TOOL_BLOCK_RE = re.compile(
    r'`\[HAS_CODE_TOOL\]`\s*=\s*\[HAS_CODE_TOOL[^\]]*\]\s*\n\n'
    r'(?P<a>\*\*Если да:\*\*.*?)\n\n'
    r'(?P<b>\*\*Если нет:\*\*.*?)\n\n'
    r'(?=Правило одинаково)',
    re.S)


def fill_template(tpl, args, whitelist_json, skeleton_json):
    yes_no = 'да' if args.robotics == 'yes' else 'нет'
    has_tool = 'да' if args.has_code_tool else 'нет'

    # Секция «Дисциплина чисел» в файле содержит строку-плейсхолдер и обе
    # ветки подряд (форматирование с переносами строк внутри абзацев,
    # поэтому ищем регуляркой по границам, а не точным совпадением текста).
    # Оставляем только применимую ветку, хвост «Правило одинаково…» не трогаем.
    m = CODE_TOOL_BLOCK_RE.search(tpl)
    if not m:
        raise RuntimeError('Не нашёл блок «Дисциплина чисел» в шаблоне API_AUTHORING.md — '
                            'файл поменялся, синхронизируй api_author.py')
    chosen = m.group('a') if args.has_code_tool else m.group('b')
    new_block = ('Модель с исполнением кода: %s.\n\n' % has_tool) + chosen + '\n\n'
    tpl = tpl[:m.start()] + new_block + tpl[m.end():]

    repl = {
        '[MODULE_ID]': args.module,
        '[SECTION_ID]': args.section,
        '[SECTION_TITLE]': args.section_title,
        '[LESSON_INDEX]': str(args.lesson_index),
        '[LESSONS_TOTAL]': str(args.lessons_total),
        '[TOPIC]': args.topic,
        '[PREV_LESSONS_SUMMARY]': args.prev or '(этот урок первый в модуле)',
        '[NEXT_LESSONS_SUMMARY]': args.next or '(этот урок последний в модуле)',
        '[NOTATION_CONVENTIONS]': args.notation or '(специальных соглашений пока нет)',
        '[NEEDS_ROBOTICS]': yes_no,
        '[HAS_CODE_TOOL]': has_tool,
        '[WHITELIST_JSON]': whitelist_json,
        '[MODULE_SKELETON_JSON]': skeleton_json,
    }
    for k, v in repl.items():
        tpl = tpl.replace(k, v)
    return tpl


def call_model(base_url, api_key, model, messages, max_tokens=24000, timeout=600, reasoning_effort=None):
    payload = {
        'model': model,
        'messages': messages,
        'max_tokens': max_tokens,
        'temperature': 0.3,
    }
    if reasoning_effort:
        # У некоторых моделей (в т.ч. deepseek-v4-flash) есть скрытые токены
        # рассуждения, и они считаются из общего max_tokens: на длинном ответе
        # модель может исчерпать лимит на рассуждениях раньше, чем начнёт
        # писать видимый content, и вернуть пустую строку. 'effort: none'
        # рассуждения отключает — для написания урока по детальной
        # инструкции они и не нужны, нужен прямой плотный вывод.
        payload['reasoning'] = {'effort': reasoning_effort}
    body = json.dumps(payload).encode('utf-8')
    req = urllib.request.Request(
        base_url, data=body,
        headers={'Authorization': 'Bearer ' + api_key, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = json.loads(r.read().decode('utf-8'))
    except urllib.error.HTTPError as e:
        detail = e.read().decode('utf-8', errors='replace')
        raise RuntimeError('HTTP %s: %s' % (e.code, detail[:1000]))
    if 'error' in data:
        raise RuntimeError('API error: %s' % json.dumps(data['error'], ensure_ascii=False)[:1000])
    choice = data['choices'][0]
    content = choice['message']['content']
    usage = data.get('usage', {})
    return content, usage


VALID_JSON_ESCAPES = set('"\\/bfnrtu')


def repair_latex_escapes(s):
    """
    Частый брак: модель пишет LaTeX-команды вроде \\dots, \\sum, \\cdot одним
    обратным слэшем вместо двух. В валидном JSON после \\ допустимы только
    " \\ / b f n r t u — всё остальное невалидный escape и роняет json.loads
    ещё до какой-либо содержательной проверки. Чиним механически: одиночный
    \\ перед НЕ-JSON-escape-символом удваиваем, чтобы получить экранированный
    обратный слэш плюс сам символ — то есть ровно то, что нужно MathJax.
    """
    out = []
    i, n = 0, len(s)
    while i < n:
        c = s[i]
        if c == '\\' and i + 1 < n:
            nxt = s[i + 1]
            out.append('\\' if nxt in VALID_JSON_ESCAPES else '\\\\')
            out.append(nxt)
            i += 2
            continue
        out.append(c)
        i += 1
    return ''.join(out)


def extract_json(text):
    """Модель иногда оборачивает ответ в ```json ... ``` или добавляет пояснение. Достаём объект."""
    text = text.strip()
    m = re.search(r'```(?:json)?\s*(\{.*\})\s*```', text, re.S)
    if m:
        text = m.group(1)
    else:
        # первая '{' до последней '}' в тексте
        start = text.find('{')
        end = text.rfind('}')
        if start != -1 and end != -1 and end > start:
            text = text[start:end + 1]
    try:
        return json.loads(text)
    except json.JSONDecodeError as e:
        if 'escape' not in str(e).lower():
            raise
        return json.loads(repair_latex_escapes(text))


# Замечания (не ошибки для validate.py), которые по регламенту проекта
# всё равно означают «урок недоделан» — AUTHORING.md называет их обязательными
# пунктами чек-листа. validate.py --run пропускает их с кодом возврата 0,
# и полная регенерация на предыдущем шаге СПОСОБНА их внести по новой, даже
# если их не было: модель, чиня одну указанную ошибку, иногда переписывает
# урок целиком заново и роняет то, что раньше было в порядке. Поэтому здесь
# успех — не просто «нет ошибок», а «нет ошибок и нет этих конкретных замечаний».
SOFT_FAIL_PATTERNS = (
    'нет ни одного блока deep',
    'мало для академического часа',
)

# validate.py само предупреждает только ниже 1200 слов — это нижняя граница
# формата, а не цель содержания. Уроки, едва перешагнувшие эту границу,
# оказывались заметно тоньше, чем писали Sonnet-агенты (в среднем 1300 слов
# против 2500). Поэтому здесь отдельный, более строгий порог: урок короче
# этого числа отправляется на дополнение, даже если validate.py доволен.
MIN_WORDS_TARGET = 1500
WORD_COUNT_RE = re.compile(r'слов (\d+) \(в среднем')


_COURSE_ARGS = []  # выставляется в main() из --course/--course-root, пробрасывается в validate.py


def run_validate(path):
    cmd = [sys.executable, VALIDATE, path, '--run', '--stats'] + _COURSE_ARGS
    proc = subprocess.run(
        cmd, capture_output=True, text=True, encoding='utf-8')
    out = (proc.stdout or '') + (proc.stderr or '')
    hard_ok = proc.returncode == 0
    soft_issues = [p for p in SOFT_FAIL_PATTERNS if p in out]

    m = WORD_COUNT_RE.search(out)
    words = int(m.group(1)) if m else None
    if words is not None and words < MIN_WORDS_TARGET:
        soft_issues.append('теория короче целевых %d слов (сейчас %d) — по регламенту нужно 2000-2500, не минимум 1200'
                            % (MIN_WORDS_TARGET, words))

    ok = hard_ok and not soft_issues
    return ok, out, soft_issues


UNDEFINED_RE = re.compile(
    r"код (\S+?)/(youDo|hw/(\S+)) — .*?NameError: name '(\w+)' is not defined")


def extract_definitions(starter):
    """
    Строки starter, которые выглядят как объявления (присваивание, import),
    без плейсхолдеров вида '...' и комментариев-подсказок. Не весь starter
    целиком — там может быть незавершённый синтаксис вида '...', который
    сам по себе не компилируется.
    """
    keep = []
    for ln in (starter or '').split('\n'):
        s = ln.strip()
        if not s or s == '...' or s.startswith('#'):
            continue
        if re.match(r'^\w+\s*=', s) or s.startswith('import ') or s.startswith('from '):
            keep.append(ln)
    return '\n'.join(keep)


def try_autofix_undefined(path):
    """
    Механическая, бесплатная починка одного частого дефекта: solution или
    solutionCode ссылается на переменную, объявленную только в starter,
    хотя эти поля обязаны быть самостоятельной программой (проверяются
    отдельно от starter). Правится подстановкой определений из starter,
    без обращения к модели. Возвращает True, если что-то поправлено.
    """
    try:
        lesson = json.load(open(path, encoding='utf-8'))
    except Exception:
        return False

    ok, report, _ = run_validate(path)
    if ok:
        return False

    fixed_any = False
    for m in UNDEFINED_RE.finditer(report):
        lesson_id, kind, hw_id, var = m.groups()

        targets = []
        if isinstance(lesson.get('lesson'), dict):
            targets = [lesson['lesson']]
        else:
            for sec in lesson.get('sections') or []:
                targets.extend(sec.get('lessons') or [])

        for l in targets:
            if l.get('id') != lesson_id:
                continue
            if kind == 'youDo':
                yd = (l.get('practice') or {}).get('youDo')
                if not yd:
                    continue
                defs = extract_definitions(yd.get('starter'))
                if re.search(r'\b%s\b' % re.escape(var), defs) and yd.get('solution'):
                    yd['solution'] = defs + '\n\n' + yd['solution']
                    fixed_any = True
            else:
                for t in (l.get('homework') or {}).get('tasks') or []:
                    if t.get('id') != hw_id:
                        continue
                    defs = extract_definitions(t.get('starter'))
                    if re.search(r'\b%s\b' % re.escape(var), defs) and t.get('solutionCode'):
                        t['solutionCode'] = defs + '\n\n' + t['solutionCode']
                        fixed_any = True

    if fixed_any:
        json.dump(lesson, open(path, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    return fixed_any


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--module', required=True)
    ap.add_argument('--section', required=True)
    ap.add_argument('--section-title', required=True)
    ap.add_argument('--lesson-index', type=int, required=True)
    ap.add_argument('--lessons-total', type=int, required=True)
    ap.add_argument('--topic', required=True)
    ap.add_argument('--prev', default='')
    ap.add_argument('--next', default='')
    ap.add_argument('--notation', default='')
    ap.add_argument('--robotics', choices=['yes', 'no'], default='no')
    ap.add_argument('--has-code-tool', action='store_true', default=False,
                     help='передавайте, если у самой модели есть исполнение кода (обычно нет)')
    ap.add_argument('--model', default=DEFAULT_MODEL)
    ap.add_argument('--max-retries', type=int, default=2)
    ap.add_argument('--out', default=None)
    ap.add_argument('--max-tokens', type=int, default=32000)
    ap.add_argument('--reasoning-effort', default='none', choices=['none', 'low', 'medium', 'high'],
                     help='у моделей с рассуждениями — их бюджет; "none" отключает совсем '
                          '(по умолчанию, т.к. рассуждения не нужны при письме по детальной инструкции)')
    _course.add_course_args(ap)
    args = ap.parse_args()

    global _COURSE_ARGS
    if args.course_root:
        _COURSE_ARGS = ['--course-root', args.course_root]
    elif args.course:
        _COURSE_ARGS = ['--course', args.course]
    course_dir = _course.resolve_root(args, ROOT)

    env = load_env()
    api_key = env.get('ROUTERAI_API_KEY') or env.get('DEEPSEEK_API_KEY')
    if not api_key:
        print('Не найден ключ. Добавьте в .env строку ROUTERAI_API_KEY=...', file=sys.stderr)
        return 1
    base_url = env.get('ROUTERAI_BASE_URL', DEFAULT_BASE_URL)

    whitelist_path = os.path.join(course_dir, 'sources', args.module + '.json')
    skeleton_path = os.path.join(course_dir, 'modules', '_wip', args.module + '--module.json')
    if not os.path.exists(whitelist_path):
        print('Нет белого списка: %s. Составьте его до вызова.' % whitelist_path, file=sys.stderr)
        return 1
    if not os.path.exists(skeleton_path):
        print('Нет скелета модуля: %s. Составьте его до вызова.' % skeleton_path, file=sys.stderr)
        return 1

    whitelist_json = open(whitelist_path, encoding='utf-8').read()
    skeleton_json = open(skeleton_path, encoding='utf-8').read()

    lesson_id = 'l%02d' % args.lesson_index
    out_path = args.out or os.path.join(
        course_dir, 'modules', '_wip', '%s--%s.json' % (args.module, lesson_id))

    tpl = extract_prompt_template()
    system_prompt = fill_template(tpl, args, whitelist_json, skeleton_json)

    print('Модуль %s, урок %d/%d: %s' % (args.module, args.lesson_index, args.lessons_total, args.topic))
    print('Модель: %s' % args.model)
    print('Промпт: %d символов' % len(system_prompt))

    messages = [
        {'role': 'system', 'content': system_prompt},
        {'role': 'user', 'content': 'Напиши урок по заданию выше. Верни только JSON, без пояснений и без markdown-обрамления.'},
    ]

    total_prompt_tokens = 0
    total_completion_tokens = 0

    for attempt in range(args.max_retries + 1):
        t0 = time.time()
        try:
            content, usage = call_model(base_url, api_key, args.model, messages,
                                         max_tokens=args.max_tokens,
                                         reasoning_effort=args.reasoning_effort)
        except Exception as e:
            print('Попытка %d: ошибка вызова API: %s' % (attempt + 1, e), file=sys.stderr)
            if attempt >= args.max_retries:
                return 1
            continue
        dt = time.time() - t0
        pt = usage.get('prompt_tokens', 0)
        ct = usage.get('completion_tokens', 0)
        rt = (usage.get('completion_tokens_details') or {}).get('reasoning_tokens', 0) or 0
        cost = usage.get('cost')
        total_prompt_tokens += pt
        total_completion_tokens += ct
        print('Попытка %d: получено %d символов за %.1f с (prompt %d, completion %d '
              '[из них рассуждение %d]%s)'
              % (attempt + 1, len(content), dt, pt, ct, rt,
                 ', $%.4f' % cost if cost is not None else ''))

        try:
            lesson = extract_json(content)
        except Exception as e:
            print('Попытка %d: ответ не разобрался как JSON: %s' % (attempt + 1, e), file=sys.stderr)
            if attempt >= args.max_retries:
                bad_path = out_path + '.broken.txt'
                open(bad_path, 'w', encoding='utf-8').write(content)
                print('Сырой ответ сохранён в %s для ручного разбора' % bad_path, file=sys.stderr)
                return 1
            messages.append({'role': 'assistant', 'content': content})
            messages.append({'role': 'user', 'content':
                              'Твой предыдущий ответ не разбирается как JSON. Верни ТОЛЬКО один '
                              'корректный JSON-объект, без пояснений и без markdown-обрамления, '
                              'целиком заново.'})
            continue

        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        json.dump(lesson, open(out_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
        print('Записано: %s' % out_path)

        ok, report, soft_issues = run_validate(out_path)

        if not ok and try_autofix_undefined(out_path):
            # Частый дефект — solution/solutionCode ссылается на переменные
            # из starter — чинится механически, без траты нового вызова API.
            ok, report, soft_issues = run_validate(out_path)
            if ok:
                print('Автопочинка (solution ссылался на переменные из starter): решено без API')

        if ok:
            print('validate.py --run: ЧИСТО (ошибок нет, обязательных замечаний нет)')
            print('Итого токенов: prompt %d, completion %d'
                  % (total_prompt_tokens, total_completion_tokens))
            return 0

        print('validate.py --run нашёл проблемы (попытка %d из %d):' % (attempt + 1, args.max_retries + 1))
        print(report[-3000:])

        if attempt >= args.max_retries:
            print('Повторы исчерпаны. Файл оставлен как есть для ручной починки оркестратором: %s' % out_path)
            return 2

        messages.append({'role': 'assistant', 'content': content})
        if soft_issues:
            # Формальных ошибок нет — validate.py вернул бы код 0 — но остались
            # замечания, обязательные по регламенту (AUTHORING.md): деталей мало,
            # модель предыдущим ответом их и внесла, регенерируя урок целиком.
            # Даём узкое точечное указание вместо всего текста отчёта: это
            # снижает риск того, что модель опять перепишет и уронит что-то ещё.
            note = ('Формальных ошибок нет, но по стандарту проекта эти замечания '
                    'обязательны к устранению: ' + '; '.join(soft_issues) + '. '
                    'Расширь и дополни ИМЕННО эти места — теорию до нормы 1200–3200 слов '
                    'по-настоящему новым содержанием (не водой), блок deep с полным выводом '
                    'или доказательством, если его нет. Всё остальное, что уже прошло проверку, '
                    'не трогай и не сокращай. Верни весь JSON целиком заново.')
        else:
            note = ('Проверка нашла проблемы. Вот полный вывод validate.py --run:\n\n' + report +
                    '\n\nИсправь ТОЛЬКО то, на что указывают ошибки и замечания. '
                    'Верни весь JSON целиком заново, полностью, а не диф и не патч.')
        messages.append({'role': 'user', 'content': note})

    return 2


if __name__ == '__main__':
    sys.exit(main())
