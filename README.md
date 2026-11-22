# heart-twin

Patient-specific beating heart twin built from ACDC cardiac cine MRI.
The plan, decisions and module notes live in the Obsidian vault, not here.

## Setup (Windows, PowerShell)

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install torch --index-url https://download.pytorch.org/whl/cpu
pip install -e ".[dev]"
hearttwin --version
```

## Checks

```powershell
ruff check .
pytest -q
```

Data is not in this repository. See `docs/adr/` for recorded decisions.
