@echo off
chcp 1251 >nul
title Учебная платформа
cd /d "%~dp0"

echo.
echo   Ищу рабочий Python...

set "PY="

rem В PATH на Windows часто лежит заглушка из Microsoft Store: файл есть,
rem но при запуске открывает магазин вместо интерпретатора. Поэтому каждый
rem кандидат проверяем делом — просим его напечатать версию.

for %%C in (py.exe python.exe python3.exe) do (
    if not defined PY (
        for /f "delims=" %%P in ('where %%C 2^>nul') do (
            if not defined PY (
                echo %%P | find /i "WindowsApps" >nul
                if errorlevel 1 (
                    "%%P" -c "import sys" >nul 2>&1
                    if not errorlevel 1 set "PY=%%P"
                )
            )
        )
    )
)

rem Если в PATH ничего живого нет, смотрим в обычных местах установки.
if not defined PY (
    for %%D in (
        "%LOCALAPPDATA%\Python\bin\python.exe"
        "%LOCALAPPDATA%\Programs\Python\Python313\python.exe"
        "%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
        "%LOCALAPPDATA%\Programs\Python\Python311\python.exe"
        "%LOCALAPPDATA%\Programs\Python\Python310\python.exe"
        "C:\Python313\python.exe"
        "C:\Python312\python.exe"
        "C:\Python311\python.exe"
    ) do (
        if not defined PY if exist %%D (
            %%D -c "import sys" >nul 2>&1
            if not errorlevel 1 set "PY=%%~D"
        )
    )
)

if not defined PY goto NOPYTHON

echo   Найден: %PY%
echo.
"%PY%" serve.py %1
goto END

:NOPYTHON
echo.
echo   ============================================================
echo    Рабочий Python не найден.
echo   ============================================================
echo.
echo    Платформе нужен локальный веб-сервер: без него браузер
echo    не даст загрузить модули уроков и не запустит Pyodide.
echo.
echo    Поставь Python с https://www.python.org/downloads/
echo    При установке обязательно отметь "Add Python to PATH".
echo.
echo    Если в PATH только заглушка из Microsoft Store — открой
echo    Параметры, Приложения, Псевдонимы выполнения приложения
echo    и выключи там python.exe и python3.exe.
echo.
echo    Запасной вариант, если Python ставить не хочешь:
echo        npx serve .
echo    затем открой адрес, который он напечатает.
echo.
echo   ============================================================
echo.

:END
pause
