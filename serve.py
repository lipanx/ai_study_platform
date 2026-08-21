#!/usr/bin/env python3
"""
Локальный сервер для учебной платформы.

Зачем он вместо `python -m http.server`:
  1. На Windows штатный http.server берёт MIME-типы из реестра и умеет
     отдавать .js как text/plain — браузер тогда отказывается исполнять скрипт.
     Здесь типы прибиты гвоздями.
  2. Pyodide просит заголовки COOP/COEP, если захочется многопоточности.
     Они выставлены заранее, чтобы потом не ловить сюрпризы.
  3. Отключено кэширование — правишь JSON урока, жмёшь F5, видишь результат.

Запуск:  python serve.py [порт]
"""

import http.server
import socketserver
import functools
import os
import sys
import webbrowser
import threading

DEFAULT_PORT = 8000

# Консоль Windows нередко живёт в cp1252/cp866 и падает на кириллице.
# Переводим вывод в UTF-8; если и это не выйдет — не рушим сервер из-за печати.
for _stream in ('stdout', 'stderr'):
    try:
        getattr(sys, _stream).reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js':   'text/javascript; charset=utf-8',
    '.mjs':  'text/javascript; charset=utf-8',
    '.css':  'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.md':   'text/markdown; charset=utf-8',
    '.svg':  'image/svg+xml',
    '.wasm': 'application/wasm',
    '.woff2': 'font/woff2',
}


class Handler(http.server.SimpleHTTPRequestHandler):

    def guess_type(self, path):
        ext = os.path.splitext(path)[1].lower()
        if ext in MIME:
            return MIME[ext]
        return super().guess_type(path)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate')
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Embedder-Policy', 'credentialless')
        super().end_headers()

    def log_message(self, fmt, *args):
        # Не засорять консоль каждым запросом за иконкой.
        if args and isinstance(args[0], str) and ' /favicon' in args[0]:
            return
        sys.stderr.write("  %s\n" % (fmt % args))


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('-')]
    no_open = '--no-open' in sys.argv

    port = DEFAULT_PORT
    if args:
        try:
            port = int(args[0])
        except ValueError:
            print(f"Не понял порт '{args[0]}', беру {DEFAULT_PORT}")

    root = os.path.dirname(os.path.abspath(__file__))
    os.chdir(root)

    handler = functools.partial(Handler, directory=root)
    socketserver.TCPServer.allow_reuse_address = True

    try:
        httpd = socketserver.TCPServer(("127.0.0.1", port), handler)
    except OSError as e:
        print(f"\n  Не удалось занять порт {port}: {e}")
        print(f"  Скорее всего сервер уже запущен. Открой http://localhost:{port}")
        print(f"  Или укажи другой порт:  python serve.py 8010\n")
        return 1

    url = f"http://localhost:{port}"
    print("\n" + "=" * 58)
    print("  Учебная платформа")
    print("=" * 58)
    print(f"  Адрес:    {url}")
    print(f"  Папка:    {root}")
    print(f"  Остановка: Ctrl+C")
    print("=" * 58 + "\n")

    if not no_open:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n  Остановлено.\n")
        httpd.shutdown()
    return 0


if __name__ == '__main__':
    sys.exit(main())
