@echo off
setlocal
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
    echo Membuat virtual environment Python...
    python -m venv .venv
)

echo Memastikan dependensi terpasang...
".venv\Scripts\python.exe" -m pip install -r requirements.txt

echo Menjalankan server chatbot di http://localhost:8000 ...
".venv\Scripts\python.exe" app.py
pause
