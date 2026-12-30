"""Diagnóstico local MT5. No imprime credenciales ni envía operaciones."""
import importlib.util
import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
for line in (ROOT / '.env').read_text(encoding='utf-8-sig').splitlines() if (ROOT / '.env').exists() else []:
    if line.strip() and not line.lstrip().startswith('#') and '=' in line:
        key, value = line.split('=', 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"\''))

paths = [
    os.getenv('MT5_TERMINAL_PATH', ''),
    r'C:\Program Files\MetaTrader 5\terminal64.exe',
    r'C:\Program Files (x86)\MetaTrader 5\terminal64.exe',
]
result = {
    'python': sys.version,
    'platform': sys.platform,
    'terminalCandidates': [{'path': path, 'exists': Path(path).is_file()} for path in paths if path],
    'metaTrader5Installed': importlib.util.find_spec('MetaTrader5') is not None,
}
if '--connect' in sys.argv and result['metaTrader5Installed']:
    import MetaTrader5 as mt5
    path = next((p for p in paths if p and Path(p).is_file()), None)
    initialized = mt5.initialize(path, timeout=15000) if path else mt5.initialize(timeout=15000)
    result['initialize'] = initialized
    result['lastError'] = mt5.last_error()
    if initialized:
        account = mt5.account_info()
        result['accountConnected'] = account is not None
        result['server'] = str(account.server) if account else None
        mt5.shutdown()
print(json.dumps(result, indent=2, ensure_ascii=False))
