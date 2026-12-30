"""Trading Eagle: read-only local MT5 -> Node market bridge (Windows).

Run with the same Windows Python interpreter used to install MetaTrader5.
No order submission or account-password logging is performed by this script.
"""
from __future__ import annotations

import argparse
import json
import os
import ssl
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]


def load_dotenv(path: Path = ROOT / '.env') -> None:
    if not path.is_file():
        return
    for raw_line in path.read_text(encoding='utf-8-sig').splitlines():
        line = raw_line.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        key, value = line.split('=', 1)
        key, value = key.strip(), value.strip()
        if value[:1] == value[-1:] and value[:1] in {'"', "'"}:
            value = value[1:-1]
        os.environ.setdefault(key, value)


load_dotenv()
try:
    import MetaTrader5 as mt5
except ImportError:
    print('Falta MetaTrader5. Ejecuta: py -m pip install -r python/requirements.txt', file=sys.stderr)
    raise SystemExit(2)


def env_bool(name: str) -> bool:
    return os.getenv(name, '').strip().lower() in {'1', 'true', 'yes'}


def initialize_terminal() -> None:
    kwargs: dict[str, Any] = {'timeout': 15000, 'portable': env_bool('MT5_PORTABLE')}
    login = os.getenv('MT5_LOGIN', '').strip()
    password = os.getenv('MT5_PASSWORD', '')
    server = os.getenv('MT5_SERVER', '').strip()
    if login:
        if not password or not server:
            raise RuntimeError('Con MT5_LOGIN debes configurar MT5_PASSWORD y MT5_SERVER.')
        kwargs.update(login=int(login), password=password, server=server)
    terminal_path = os.getenv('MT5_TERMINAL_PATH', '').strip()
    args = (terminal_path,) if terminal_path else ()
    if not mt5.initialize(*args, **kwargs):
        raise RuntimeError(f'No se pudo inicializar MT5: {mt5.last_error()}')


def post_json(url: str, token: str, payload: dict[str, Any]) -> None:
    request = urllib.request.Request(
        url, data=json.dumps(payload, allow_nan=False).encode('utf-8'),
        headers={'Content-Type': 'application/json', 'Authorization': f'Bearer {token}'},
        method='POST',
    )
    with urllib.request.urlopen(request, timeout=10, context=ssl.create_default_context()) as response:
        if not 200 <= response.status < 300:
            raise RuntimeError(f'HTTP {response.status}: {response.read(300).decode("utf-8", "replace")}')


def candles(symbol: str, timeframe: Any, count: int) -> list[dict[str, Any]]:
    rates = mt5.copy_rates_from_pos(symbol, timeframe, 0, count)
    if rates is None:
        return []
    return [
        {'time': int(r['time']), 'open': float(r['open']), 'high': float(r['high']),
         'low': float(r['low']), 'close': float(r['close']), 'volume': int(r['tick_volume'])}
        for r in rates
    ]


def account_payload() -> dict[str, Any]:
    account = mt5.account_info()
    if account is None:
        raise RuntimeError(f'MT5 no tiene una cuenta conectada: {mt5.last_error()}')
    positions = mt5.positions_get() or ()
    return {
        'balance': float(account.balance), 'equity': float(account.equity),
        'openPositions': len(positions), 'floatingPnl': float(account.profit),
        'serverName': str(account.server), 'terminalTime': int(time.time()),
        'positions': [
            {'ticket': int(p.ticket), 'symbol': str(p.symbol), 'volume': float(p.volume),
             'type': int(p.type), 'priceOpen': float(p.price_open), 'profit': float(p.profit)}
            for p in positions
        ],
    }


def symbol_payload(symbol: str, account: dict[str, Any]) -> dict[str, Any] | None:
    if not mt5.symbol_select(symbol, True):
        print(f'[{symbol}] No disponible: añádelo a Observación de mercado.', file=sys.stderr)
        return None
    info, tick = mt5.symbol_info(symbol), mt5.symbol_info_tick(symbol)
    if info is None or tick is None:
        print(f'[{symbol}] Sin información/tick: {mt5.last_error()}', file=sys.stderr)
        return None
    return {
        **{key: value for key, value in account.items() if key != 'positions'},
        'symbol': str(info.name), 'bid': float(tick.bid), 'ask': float(tick.ask),
        'spread': max(0.0, float(tick.ask - tick.bid)), 'digits': int(info.digits),
        'point': float(info.point), 'tickValue': float(info.trade_tick_value),
        'tickSize': float(info.trade_tick_size), 'contractSize': float(info.trade_contract_size),
        'minLot': float(info.volume_min), 'lotStep': float(info.volume_step),
        'terminalTime': int(tick.time), 'h4': candles(symbol, mt5.TIMEFRAME_H4, 80),
        'h1': candles(symbol, mt5.TIMEFRAME_H1, 100),
        'm15': candles(symbol, mt5.TIMEFRAME_M15, 120),
    }


def run(once: bool = False) -> int:
    app_url = os.getenv('APP_URL', 'http://localhost:3000').strip().rstrip('/')
    token = os.getenv('MT5_BRIDGE_TOKEN', '').strip()
    if len(token) < 8:
        raise RuntimeError('Configura MT5_BRIDGE_TOKEN (mínimo 8 caracteres) en .env.')
    symbols = [item.strip() for item in os.getenv('MT5_SYMBOLS', 'EURUSD').split(',') if item.strip()]
    if not symbols:
        raise RuntimeError('Configura al menos un símbolo en MT5_SYMBOLS.')
    poll = max(2.0, float(os.getenv('MT5_POLL_SECONDS', '2')))
    initialize_terminal()
    try:
        account = account_payload()
        print(f'MT5 conectado: {account["serverName"]}. Sincronizando {", ".join(symbols)} (solo lectura).')
        while True:
            account = account_payload()
            post_json(f'{app_url}/api/mt5/heartbeat', token, account)
            for symbol in symbols:
                payload = symbol_payload(symbol, account)
                if payload:
                    post_json(f'{app_url}/api/mt5/ingest', token, payload)
                    print(f'{payload["symbol"]}: bid={payload["bid"]} ask={payload["ask"]}')
            if once:
                return 0
            time.sleep(poll)
    except urllib.error.HTTPError as error:
        detail = error.read(500).decode('utf-8', 'replace')
        raise RuntimeError(f'El servidor respondió HTTP {error.code}: {detail}') from error
    finally:
        mt5.shutdown()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--once', action='store_true', help='Envía una lectura y termina.')
    arguments = parser.parse_args()
    try:
        raise SystemExit(run(arguments.once))
    except (RuntimeError, urllib.error.URLError) as error:
        print(f'ERROR: {error}', file=sys.stderr)
        raise SystemExit(1)


