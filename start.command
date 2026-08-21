#!/bin/bash
# Запуск учебной платформы на macOS/Linux.
# Двойной клик в Finder не сработает для .sh — либо `chmod +x start.sh && ./start.sh`
# в Terminal, либо просто `python3 serve.py`.

cd "$(dirname "$0")"

PY=""
for cand in python3 python; do
  if command -v "$cand" >/dev/null 2>&1; then
    PY="$cand"
    break
  fi
done

if [ -z "$PY" ]; then
  echo
  echo "  Python не найден. Поставь python3: https://www.python.org/downloads/"
  echo "  На macOS проще всего через Homebrew:  brew install python3"
  echo
  exit 1
fi

echo
echo "  Запускаю на $PY..."
exec "$PY" serve.py "$@"
