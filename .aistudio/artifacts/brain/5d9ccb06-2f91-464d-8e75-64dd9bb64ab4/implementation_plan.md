# Plan de Aceleración y Estabilidad del Analizador IA de Capturas

Optimización integral del flujo de subida y análisis de capturas para eliminar bloqueos de carga, errores 503/200 y fallos al cargar imágenes desde teléfono y PC, incorporando un selector directo entre modo **Rápido** y modo **Completo**.

---

## User Review & Critical Decisions

> [!IMPORTANT]
> Decisiones confirmadas a partir de tus respuestas:
> - **Selector de Velocidad**: Se agregará un control segmentado visible (`Rápido` / `Completo`) para elegir entre respuesta inmediata (2–4 s) o auditoría profunda completa.
> - **Corrección en Teléfono y PC**: Se resolverán conjuntamente los cuatro fallos reportados (bloqueo cargando, saturación 503, respuesta 200 vacía/HTML y error al procesar capturas en móvil).
> - **Seguridad de Señal**: Incluso en modo `Rápido`, la app seguirá devolviendo veredicto (**COMPRA / VENTA / ESPERAR / NO ENTRAR**), precios numéricos exactos (**Entrada / SL / TP 1:2**), regla de cierre de vela y coordenadas visuales sobre la imagen M15.

---

## 1. Overview & Core Concept

- **Qué Hace**: Acelera el motor de análisis de capturas y blindaje de subida de archivos para que tanto en la app instalada del teléfono (PWA) como en computadora las imágenes se procesen al instante, el análisis nunca se quede colgado indefinidamente y cualquier saturación momentánea se resuelva con failover rápido y mensajes claros.
- **Usuario Objetivo**: Traders operando en MetaTrader 5, TradingView, Deriv o Weltrade desde celular o PC que necesitan confirmar gatillos M15 en segundos sin que la app se congele.
- **Beneficio Principal**: Reducción del tiempo de espera de ~15–60+ segundos a **2–4 segundos en modo Rápido** y **6–12 segundos en modo Completo**, con límite máximo garantizado de espera, botón de cancelación y subida confiable desde cualquier galería móvil.

---

## 2. User Experience & Visual Design

### Flujos Principales

1. **Subida de Capturas sin Errores (Móvil y PC)**:
   - Al elegir capturas desde galería móvil, cámara, WhatsApp o pegar con `Ctrl+V` en PC, la app acepta imágenes aunque el navegador móvil no envíe el tipo MIME completo (validando también por extensión `.jpg`, `.jpeg`, `.png`, `.webp`, `.jfif`).
   - El redimensionamiento se ejecuta con decodificación ligera (`createObjectURL` / `createImageBitmap`) mostrando indicador breve de preparación y avisando con claridad si una imagen está dañada, supera el límite de 3 capturas o usa un formato no compatible.
2. **Selector `Rápido` vs `Completo`**:
   - Encima del botón principal de análisis aparece un selector segmentado de 2 opciones con bordes sutiles de `1px` sobre fondo oscuro (`#0B0F17` / `#111827`):
     - **Rápido (2–4 s)** *(predeterminado en móvil o seleccionable en un toque)*: Prioriza velocidad máxima usando visión ligera, compresión ágil (`840px`) y prompt compacto con veredicto, precios exactos, vela de cierre y coordenadas M15.
     - **Completo (Detalle JR)**: Ejecuta la auditoría extendida Top-Down (`H4 + H1 + M15`), lectura detallada de indicadores y razonamiento completo con failover automático.
3. **Progreso Vivo y Cancelación (Cero Bloqueos)**:
   - Durante el análisis, el botón muestra un temporizador real en segundos (`tabular-nums`, ej. `Analizando · 3s`) y un botón compacto **Cancelar** junto a él para abortar al instante si el usuario desea cambiar la captura o el modo.
   - Si el servidor tarda más del límite estricto (14 s en Rápido / 22 s en Completo), la petición se aborta limpiamente y ofrece cambiar a modo Rápido o reintentar sin quedar "trabada".

### Identidad Visual y Composición

- **Estilo**: Terminal Quant oscuro coherente con el resto de la aplicación (`#0B0F17` fondo base, `#111827` paneles planos con borde `1px` `border-slate-800`, acento ámbar `#F59E0B` para acciones principales, esmeralda `#10B981` para compra y rojo `#EF4444` para venta).
- **Tipografía y Datos**: `Plus Jakarta Sans` y `DM Sans` para títulos y guías; `JetBrains Mono` con `tabular-nums` en el contador de segundos, peso de imagen y precios exactos de Entrada/SL/TP.
- **Disciplina de Interfaz**: Sin tarjetas anidadas innecesarias, sin puntos decorativos parpadeantes ni cápsulas tipo píldora decorativas; estados vacíos, de carga y error con acciones directas de recuperación (`Reintentar`, `Cancelar`, `Cambiar a Rápido`).

---

## 3. Key Product Decisions & Trade-Offs

- **Decisión 1 — Enrutamiento Inteligente `Rápido` vs `Completo` en el Backend**:
  - *Enfoque elegido*:
    - En **Modo Rápido**, el servidor invoca directamente el modelo de menor latencia (`gemini-3.1-flash-lite`, pensamiento mínimo por defecto), envía un prompt optimizado y comprimido enfocado en decisión, precios exactos, vela de cierre y coordenadas M15, con timeout estricto de `9 s` y 1 solo failover rápido si hay `503`.
    - En **Modo Completo**, utiliza `gemini-4-hydrogen` con `ThinkingLevel.LOW` (o salta directo a `gemini-3.1-flash-lite` si el circuito de enfriamiento por `503` está activo) con límite global de `16 s` para todos los intentos combinados.
  - *Por qué*: Actualmente el servidor encadenaba hasta 4 intentos de 12 s cada uno y el cliente repetía 2 veces (superando los 90 s y provocando que el navegador o el proxy cortaran la conexión devolviendo `200` vacío o `504`). Limitar la cadena y usar `gemini-3.1-flash-lite` para el modo Rápido elimina el cuello de botella y evita amplificar errores `503`.
  - *Alternativas descartadas*: Usar solo streaming de texto sin JSON estructurado habría roto el trazado automático de precios y vela de cierre sobre la imagen M15.

- **Decisión 2 — Control de Tiempo (`AbortController`) y Resiliencia contra `Error 200` y `503`**:
  - *Enfoque elegido*:
    - Cada petición desde el navegador llevará su propio `AbortController` sincronizado con el modo seleccionado (`16 s` en Rápido, `25 s` en Completo) más botón manual de cancelación.
    - En el backend, toda ruta API responderá con `Cache-Control: no-store`, validación estricta del objeto JSON devuelto y un presupuesto de tiempo total (`deadlineMs`) para no intentar más reintentos si ya casi expira la ventana HTTP.
    - En la configuración PWA móvil, asegurar que las rutas `/api/*` nunca sean interceptadas ni cacheadas por el Service Worker y forzar actualización limpia de versión en teléfono (`skipWaiting` / `clientsClaim`) para que la app instalada no conserve código antiguo.
  - *Por qué*: Un Service Worker o sesión caducada en la app del teléfono podía responder con HTML o cuerpo vacío con código `200`; además, la falta de `AbortController` dejaba la pantalla girando indefinidamente ante cortes de red móvil.

- **Decisión 3 — Pipeline Ligero de Procesamiento de Imágenes Móviles**:
  - *Enfoque elegido*: Reemplazar la lectura pesada directa por `URL.createObjectURL` + decodificación controlada con límite de tiempo (`timeout` de decodificación), soporte para archivos sin `file.type` en Android/iOS, y ajuste adaptativo de resolución (`840px` calidad `0.76` en Rápido; `1120px` calidad `0.82` en Completo).
  - *Por qué*: Reducir el tamaño en bytes de ~300 KB por captura a ~60–110 KB en modo Rápido acelera tanto la subida en datos móviles 4G/5G como la inferencia multimodal de visión en el servidor.

---

## 4. Technical Architecture & Data Strategy

### Diagrama de Arquitectura y Flujo

```
┌──────────────────────────────────────────────────────────────────────────┐
│                 CLIENTE WEB / APP MÓVIL PWA (React UI)                   │
│                                                                          │
│  [Selector Modo: Rápido | Completo]   [Dropzone Móvil/PC + Ctrl+V]       │
│                 │                                    │                   │
│                 ▼                                    ▼                   │
│       Preprocesador de Imagen (ObjectURL + Resize Adaptativo)            │
│       · Rápido: máx 840px JPEG 0.76    · Completo: máx 1120px JPEG 0.82 │
│                 │                                                        │
│                 ▼                                                        │
│       Controlador de Petición (AbortController + Reloj en vivo + Cancel) │
│       · Límite 16s (Rápido) / 25s (Completo) · Cache-Control: no-store   │
└─────────────────┬────────────────────────────────────────────────────────┘
                  │ POST (JSON + mode: 'fast' | 'full')
                  │ (Service Worker PWA excluido explícitamente para /api/*)
                  ▼
┌──────────────────────────────────────────────────────────────────────────┐
│                    SERVIDOR EXPRESS (Backend Proxy)                      │
│                                                                          │
│  1. Validación rápida de payload y presupuesto global de tiempo (deadline)│
│  2. Router de Modelo según Modo + Estado de Saturación:                  │
│     ├─ Modo Rápido   ──► gemini-3.1-flash-lite (9s) ─► fallback 1x (6s)  │
│     └─ Modo Completo ──► gemini-4-hydrogen [LOW] (11s) ─► flash-lite (7s)│
│  3. Extractor + Validador estricto de JSON (impide 200 vacíos/inválidos) │
│  4. Middleware JSON único de errores (400 / 413 / 429 / 503 / 504)       │
└─────────────────┬────────────────────────────────────────────────────────┘
                  │ JSON validado (verdict, exactPrices, visualSignal)
                  ▼
┌──────────────────────────────────────────────────────────────────────────┐
│             RENDERIZADO DE SEÑAL Y VELA DE CONFIRMACIÓN M15              │
│  · Canvas anotado con Entrada / SL / TP exactos + miniatura de vela      │
│  · Tira de números precisos + guía visual de cierre + análisis JR        │
└──────────────────────────────────────────────────────────────────────────┘
```

### Modelo de Estado e Interacciones Clave

- **Estado del Analizador**:
  - `analysisMode: 'fast' | 'full'` (por defecto `'fast'` para respuesta veloz desde el primer uso, con cambio instantáneo en pantalla).
  - `images`: almacena una versión base para vista previa y permite re-comprimir o escalar según el modo elegido sin pedir al usuario que vuelva a subir la imagen si cambia entre `Rápido` y `Completo`.
  - `isProcessingFiles`: indica brevemente cuando el teléfono está optimizando una foto pesada y muestra aviso claro si algún archivo falla o excede el máximo de 3 imágenes.
  - `elapsedSeconds` + `abortControllerRef`: actualiza el tiempo transcurrido cada segundo mientras analiza y permite abortar limpiamente tanto al pulsar **Cancelar** como al desmontar la vista o alcanzar el límite de seguridad.
- **Recuperación de Errores**:
  - `503` (saturación): activa enfriamiento temporal de `gemini-4-hydrogen` en servidor y sugiere reintentar o usar **Rápido**.
  - `200` no JSON / sesión refrescada: detectado antes de parsear, mostrando aviso claro para recargar o reintentar sin códigos confusos.
  - Error de subida móvil: captura MIME vacío, archivos corruptos o formatos HEIC no decodificables por el navegador con mensaje específico en español.
