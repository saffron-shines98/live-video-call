if (-not (Test-Path ".venv")) {
    py -3 -m venv .venv
}

.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
