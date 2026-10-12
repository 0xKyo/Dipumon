@echo off
rem Sirve la web (carpeta dist) en http://localhost:8000
cd /d "%~dp0dist"
set PORT=8000

where python >nul 2>nul
if %errorlevel%==0 (
    start "" "http://localhost:%PORT%"
    python -m http.server %PORT%
    goto :eof
)

where npx >nul 2>nul
if %errorlevel%==0 (
    start "" "http://localhost:%PORT%"
    npx --yes serve -l %PORT% .
    goto :eof
)

echo No se encontro Python ni Node: abriendo index.html directamente.
start "" "%~dp0dist\index.html"
