# Conectores locales MT5 y Deriv

## MT5 con Python en Windows

La librería `MetaTrader5` se comunica con la terminal de escritorio mediante IPC. Debe ejecutarse en el mismo PC/VPS Windows en el que está abierta la terminal MT5. No es una librería para navegador ni para Linux/macOS nativo.

1. Instala MetaTrader 5 del bróker y abre la cuenta demo (recomendado para las pruebas).
2. Copia `.env.example` a `.env`. Configura `MT5_BRIDGE_TOKEN` con un secreto aleatorio largo: no es la contraseña de MT5. Este valor lo comparten `server.ts` y `python/mt5_bridge.py` para autenticar el envío.
3. Si la terminal ya tiene iniciada la cuenta deseada, deja `MT5_LOGIN`, `MT5_PASSWORD` y `MT5_SERVER` vacíos. Si quieres que Python seleccione la cuenta, completa los tres: número de cuenta, contraseña y nombre exacto del servidor. No uses la contraseña de solo lectura para una futura ejecución de órdenes.
4. `MT5_TERMINAL_PATH` es opcional si solo hay una instalación detectable. En instalaciones de bróker usa la ruta absoluta a `terminal64.exe`.
5. Escribe en `MT5_SYMBOLS` los nombres exactos mostrados por el bróker (pueden ser `EURUSD.a`, `XAUUSD.pro`, etc.).
6. Ejecuta en la carpeta del proyecto:

```powershell
py -m pip install -r python/requirements.txt
py python/diagnose_mt5.py --connect
npm run dev
```

En otro terminal, con la app ya iniciada:

```powershell
py python/mt5_bridge.py --once
py python/mt5_bridge.py
```

El segundo proceso debe permanecer abierto. Publica balance, equidad, posiciones, bid/ask, spread y velas H4/H1/M15 en los endpoints Bearer existentes. En la pantalla **MT5 en Vivo**, pega `MT5_BRIDGE_TOKEN` y pulsa **Comprobar conexión**.

La alternativa EA `JR_DataBridge.mq5` sigue disponible; no ejecutes EA y puente Python con el mismo token si no necesitas duplicar el tráfico.

### Trading MT5

`mt5_bridge.py` es deliberadamente de solo lectura: no contiene `order_send`. `MT5_ENABLE_TRADING` es una reserva de configuración y **no activa ejecución** en esta versión. Antes de añadir operaciones reales hace falta una revisión separada de confirmación, límites de volumen/riesgo, slippage, `magic`, idempotencia y pruebas demo.

## Deriv

La app consulta velas y OHLC mediante `wss://api.derivws.com/trading/v1/options/ws/public`. Para la cuenta, el backend llama a `GET /trading/v1/options/accounts`, solicita un OTP temporal con `POST .../{accountId}/otp` y abre `/trading/v1/options/ws/demo`. El navegador recibe datos mediante HTTP/SSE, nunca el token de Deriv ni el OTP. La ejecución usa `proposal` con `underlying_symbol`, seguido de `buy` y `proposal_open_contract`.

- `DERIV_APP_ID`: UUID de la aplicación PAT del portal actual de Deriv (no el antiguo `app_id` numérico).
- `DERIV_API_TOKEN`: Personal Access Token vigente de una cuenta **demo**, con permisos `read` y `trade`. Un token vencido devuelve 401; no lo añadas a componentes React.
- `DERIV_CONTROL_TOKEN`: secreto local independiente, de 32+ caracteres, para autorizar los endpoints de control.
- `DERIV_ENABLE_TRADING=true` permite habilitar trading demo desde el panel; al reiniciar vuelve a estar desactivado en la sesión.
- `DERIV_AUTONOMOUS_ENABLED=true` permite activar autonomía después de habilitar trading demo.
- `DERIV_ALLOW_REAL=false`: mantenlo así durante las pruebas. El panel no permite activar una cuenta real.

Después de reiniciar, abre **Escáner → Cuenta Deriv oficial**. Introduce `DERIV_CONTROL_TOKEN` y `OPERAR_DEMO`, pulsa **Activar trading demo** y después **Guardar / Detener autonomía** para suscribir el tick sin activar compras automáticas. El contador **Deriv Oficial Live** cuenta símbolos con velas oficiales en el último escaneo; no es el estado de autorización de la cuenta.

Reinicia `npm run dev` después de editar `.env`. Comprueba `GET /api/deriv/config` y `/api/deriv/stream?symbol=frxEURUSD&timeframe=M15`. Los mercados Forex pueden estar cerrados durante el fin de semana; la interfaz identifica los datos de fallback como `SIMULADO` y bloquea señales activas.

No se ha añadido `websocket-client`: es un paquete Python distinto de la librería `ws` de Node ya utilizada por este proyecto.
