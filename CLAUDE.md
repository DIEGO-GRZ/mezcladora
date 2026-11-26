# Mezcladora Personal

App de escritorio para Windows que reemplaza a VirtualDJ: mezclar música y video desde el teclado de la laptop, sin marca de agua, con stems por IA (instrumental / acapella), video en segunda pantalla y funciones para dar temas y llevar el sonido de obras de teatro.

Documento de diseño completo (funciones premium, técnicas de DJ, fuentes): https://claude.ai/code/artifact/22c8788d-e55e-4f8e-8a7a-04a03c212f09

## Cómo trabajar conmigo (Diego)

- Responde en **español**.
- Entrega el código **por pasos pequeños**, no todo de golpe. Al terminar cada paso, dime cómo probarlo y espera mi confirmación antes de seguir.
- **Pregunta** cuando algo no esté claro en vez de suponer.
- Agrega por tu cuenta validaciones, manejo de errores y protecciones contra errores en vivo (ver "Reglas").
- Haz un commit de Git al cerrar cada paso que funcione.

## Equipo donde corre

| Componente | Detalle |
| --- | --- |
| Sistema | Windows, 64 bits |
| Procesador | AMD Ryzen 7 7435HS |
| RAM | 8 GB (justa: no correr la IA mientras se mezcla) |
| GPU | NVIDIA GeForce RTX 2050, 4 GB VRAM |
| Disco | ~82 GB libres |
| Audio | Bocinas Bluetooth (salida principal) + audífonos de cable (pre-escucha) |
| Video | Segunda pantalla (proyector o TV) |

## Reglas de diseño (no negociables)

1. **Teclado primero:** toda función tiene tecla directa, sin Alt ni Ctrl. Usar `e.code` (posición física), no `e.key`. **Excepción decidida por Diego:** la búsqueda de la biblioteca es solo con el mouse (clic en la caja para escribir, clic fuera o Enter para volver; mientras se escribe, las teclas de la mezcladora están en pausa salvo Esc = Pánico).
2. **Nada automático que quite control:** nada sube o baja volumen por su cuenta. El talkover (bajar música al hablar) es **opcional y apagado por defecto**; en teatro a veces se sube la música a propósito.
3. **Video solo en la segunda pantalla.** En la laptop no se muestra imagen salvo una vista previa opcional, apagada por defecto.
4. **La mezcladora nunca espera a la IA:** los stems se preparan antes; en vivo solo se lee del disco.
5. **Protecciones en vivo:** confirmar antes de reemplazar un deck que está al aire, avisar si se desconecta un dispositivo de audio, aviso al cerrar con música sonando, el foco nunca se queda en botones (Espacio no debe "presionarlos").
6. **Ahorro de disco:** stems comprimidos (Opus), carpeta de stems configurable y botón "Liberar espacio". **Decidido por Diego:** se preparan solos los de toda la biblioteca (viejas y nuevas, las agregadas más recientemente primero, detrás de lo pedido a mano), solo con la música parada. Una canción cancelada a mano o liberada con "Liberar espacio" queda `stems = 'no'` y no vuelve a entrar sola (sí si se pide).

## Estado actual: prototipo

`prototipo/mezcladora.html` (un solo archivo, corre en Chrome desde localhost) ya tiene:

- Dos decks que aceptan audio y video, carga por arrastre o tecla.
- Crossfader de potencia constante; transición automática con curva programada (`setValueCurveAtTime`), que sigue funcionando aunque la ventana no esté visible.
- Marca de inicio por canción para saltar intros, guardada por `nombre|tamaño`.
- Salida principal y de audífonos separadas: principal con `AudioContext.setSinkId`, audífonos con un bus aparte → `MediaStreamDestination` → `<audio>` con `setSinkId`. La pre-escucha va antes del fader de volumen.
- Ventana de video: recibe la imagen de cada deck con `captureStream()`, funde según el crossfader, pantalla en negro con V.
- Barra que parpadea en los últimos 30 s del deck al aire.

Reutilizar su lógica de audio y teclado al migrar; no reescribir desde cero.

## Estado actual: app de Electron (etapas 1, 1.5 y 2 terminadas)

Se arranca con `npm start`. Lo que ya existe en `app/`:

- **Páginas servidas con `app://mezcladora/...`** (`protocol.handle` en `app/main/main.js`), solo archivos dentro de `app/`. Las canciones de la biblioteca se sirven en `app://mezcladora/medio/<id>` con peticiones por rangos; solo se sirven rutas que están en la biblioteca. Mismo origen para todo, así Web Audio y `captureStream()` funcionan sin CORS.
- **Mezcladora** (`app/renderer/`): el prototipo separado en `index.html`, `estilos.css` y `mezcladora.js`, con su misma lógica. CSP estricto, sin scripts en línea.
- **Ventana de video** (`app/video/`): la abre la mezcladora con `window.open` (comparten proceso y recibe la imagen con `captureStream()`). El proceso principal la pone a pantalla completa en la pantalla donde no está la mezcladora, la oculta si no hay segunda pantalla y la mueve al conectar/desconectar. No es enfocable, no se puede cerrar y no sale en la barra de tareas.
- **Biblioteca** (`app/main/biblioteca.js`): SQLite con `node:sqlite` (integrado, sin módulos nativos) en `datos/biblioteca.sqlite`. Esquema versionado con `PRAGMA user_version` (copia `biblioteca.antes-vN.sqlite` antes de migrar). Título y artista se separan del nombre del archivo (`app/main/nombres.js`) y se pueden corregir a mano (`nombre_manual = 1`, el rescaneo no los pisa). **Refleja el Explorador:** un vigilante (`fs.watch` recursivo en `main.js`) revisa las carpetas 1.5 s después de cualquier cambio (también al abrir y con Actualizar). Un archivo movido o renombrado se reconoce (mismo nombre+tamaño, o tamaño+fecha) y conserva análisis, stems, marcas y escenas; lo que ya no está queda `falta = 1` y la interfaz no lo muestra (vuelve con sus datos si reaparece); si falta la carpeta entera y su disco no está conectado, no se toca. Lo que se está copiando (EBUSY) espera a la siguiente revisión. Carpetas agregadas una dentro de otra se unen en una sola raíz (`unirCarpetas`). Panel de carpetas en árbol (subcarpetas tal como están en disco): una carpeta muestra solo sus canciones sueltas, como el Explorador; la búsqueda siempre busca en toda la biblioteca y al borrarla se vuelve a la carpeta abierta. Botón "Preparar carpeta" (con la carpeta abierta): encola sus canciones sin stems tras confirmar cuántas son, MB y minutos estimados.
- **Protecciones:** una sola instancia, sin menú (evita Ctrl+R), aviso al cerrar con música sonando, recarga si la página se cae, sin throttling en segundo plano.

## Diseño de la interfaz (referencia obligatoria)

- Archivo: `diseno/Main.dc.html` (y `diseno/pantalla-dj.png` si existe). El `.dc.html` es **solo referencia** de layout, colores y textos: no se ejecuta tal cual. Ignorar `support.js`, `<x-dc>`, `<sc-for>` y la clase `DCLogic`; construir la interfaz real en `app/renderer/`.
- Diseño en línea: https://claude.ai/artifact/HfcAoHLmwop1P5armGxkZz
- **Vista única (pedido de Diego, referencia: su captura de VirtualDJ):** todo debe caber sin desplazar la página en su laptop (1536×816 útiles, escala 125 %): decks compactos (botones en filas de 8 con la tecla en una etiqueta chica en la esquina), biblioteca grande (~13 filas) y arrastre directo de filas de la biblioteca a un deck. La franja de formas de onda (cabezal fijo al centro, ~15 s visibles, rejilla de pulsos) va arriba y es compacta.
- Estructura de arriba a abajo: barra superior (modo DJ/Temas/Teatro, estado de bocinas/audífonos/TV, medidor maestro con limitador, botón Pánico) → formas de onda de A y B con cabezal al centro → Deck A | Mixer | Deck B → Biblioteca (carpetas, tabla, panel de video y cola de preparación).
- Colores: fondo `#0D0F12`, paneles `#15181D`, controles `#1C2027`, bordes `#2A2F38`, texto `#E9ECF1`, texto secundario `#9AA3B2`, deck A `#2EC4E6`, deck B `#F0609E`, listo/al aire `#4ADE80`, aviso `#F5B942`, marca de salida `#FB923C`, pánico `#E5484D`.
- Tipografías (Google Fonts, empaquetarlas localmente en Electron): Barlow (texto), Barlow Condensed (etiquetas y títulos), JetBrains Mono (BPM, tiempos, teclas).
- Cada botón muestra su tecla en una etiqueta tipo tecla. Tono en notación Camelot, en verde si es compatible con el deck al aire. Resolución de video en amarillo si es menor a 720p.

### Teclas

**Son configurables** (Diego es zurdo: con la derecha usa el mouse, la transición y el crossfader). Todas salen de `app/renderer/teclas.js`; los botones muestran la tecla elegida (`<kbd data-tecla="...">`). Hay dos distribuciones y encima se pueden cambiar teclas sueltas. **Esc siempre es Pánico** y no se puede reasignar.

**Distribución zurda (la predeterminada):** lo más usado de los dos decks con la mano izquierda.

| Acción | Deck A | Deck B |
| --- | --- | --- |
| Play / pausa | Q | A |
| Pre-escucha en audífonos | W | S |
| Ir al inicio marcado | E | D |
| Marcar inicio (Shift = borrar) | R | F |
| −5 s / +5 s | Z / X | C / V |
| Loop de 4 tiempos / Sync | M / , | . / - |
| Efecto | G | H |
| Stems Voz / Melodía / Bajo / Batería (Shift = Acapella / Instrumental / Kick / HiHat) | U I O P | J K L Ñ |
| Hot cues 1-4 (Shift = guardar) | 1 2 3 4 | 7 8 9 0 |

Globales iguales en las dos distribuciones (ver abajo), más F10 = configuración.

**Distribución del diseño (diestra).** Teclado latinoamericano. Usar `e.code`.

| Acción | Deck A | Deck B |
| --- | --- | --- |
| Play / pausa | Q | U |
| Pre-escucha en audífonos | W | I |
| Marcar inicio (Shift = borrar) | E | O |
| Ir al inicio marcado | R | P |
| −5 s / +5 s | A / S | J / K |
| Loop de 4 tiempos | D | L |
| Sync | F | Ñ |
| Efecto | G | H |
| Stems Voz / Melodía / Bajo / Batería | Z / X / C / V | M / , / . / - |
| Acapella / Instrumental / Kick / HiHat | Shift + Z / X / C / V | Shift + M / , / . / - |
| Hot cues 1-4 (Shift = guardar) | 1 2 3 4 | 7 8 9 0 |

Modo Teatro: Espacio = GO, Shift+Espacio = parar escena, R/F = inicio de la escena cargada en el deck, Shift+R/F = su fin. Globales: Shift+↑ / Shift+↓ = velocidad de los dos decks ±0.5 %, N = preparar stems, Shift+N = preparar urgente (aunque haya música), Espacio = transición, Shift+Espacio = corte, ← → = crossfader (Shift = paso grande), T = duración de transición (4/8/16/32 s), F1-F6 = estilo de transición (mezcla larga, corte, filtro, eco de salida, loop y subida, cambio de voz), B = video en negro, mantener `<` = bajar la música (talkover manual), Esc = pánico, ↑ ↓ = moverse en la biblioteca, Enter = cargar en A, Shift+Enter = cargar en B.

## Arquitectura objetivo

```
mezcladora-personal/
  CLAUDE.md
  prototipo/mezcladora.html     # referencia, no se borra
  diseno/Main.dc.html           # diseño de la interfaz (solo referencia)
  app/                          # Electron
    main/                       # proceso principal: ventanas, pantallas, archivos, SQLite, preparador.js (administra Python)
    preload/                    # puente seguro (contextBridge)
    renderer/                   # interfaz de la mezcladora + motor de audio
    video/                      # ventana de salida de video
  preparador/                   # Python como proceso hijo de Electron (.venv no se sube a Git)
    servicio.py                 # recibe órdenes JSON por stdin, responde eventos JSON por stdout
    separar.py                  # Demucs htdemucs → voz/bateria/bajo/melodia.opus
    analisis.py                 # BPM, tono, detección de voz
  datos/                        # en .gitignore: biblioteca.sqlite, config.json, stems/ (la carpeta de stems se puede mover desde Configuración)
```

- **Electron:** `contextIsolation: true`, `nodeIntegration: false`, todo acceso a disco por IPC desde el preload. Servir archivos locales con un protocolo propio (`protocol.handle`) que soporte peticiones por rangos para poder adelantar en videos largos.
- **Segunda pantalla:** usar el módulo `screen` de Electron para abrir la ventana de video en pantalla completa en la pantalla externa y moverla sola si se conecta o desconecta.
- **Biblioteca:** SQLite (canciones, marcas, cues, BPM, tono, resolución del video, estado de stems). Migrar las marcas guardadas en `localStorage` del prototipo si es posible.
- **Preparador (decidido: proceso hijo, no FastAPI):** Electron arranca `preparador/servicio.py` solo cuando hay algo en la cola y lo apaga tras 2 min sin trabajo. Se hablan por stdin/stdout (sin puertos; si la mezcladora se cae, Python termina al cerrarse su entrada). Una canción a la vez; mientras suena música no empieza nada nuevo y lo que está en curso se pausa entre bloques de Demucs. **Excepción: urgente (Shift+N)**: va al frente de la cola y se prepara aunque haya música (una normal a medias le cede el lugar y vuelve a la cola). Python corre con prioridad baja (`os.setPriority`). La cola y el estado (`stems`: cola/preparando/listo/error/no) viven en SQLite. Orden de trabajo: stems urgentes → análisis → stems normales. Stems en `datos/stems/<sha1(nombre|tamaño)[:16]>/`.
  - **Análisis (etapa 3):** `preparador/analisis.py` (librosa, sin GPU): BPM con ajuste fino por peine de armónicas 1-4 sobre la curva de golpes (coincide con VirtualDJ ±0.25 en 7 de 8 pruebas; el reggaetón 3+3+2 puede engañarlo), primer pulso, tono Krumhansl → Camelot, forma de onda (100/s, 3 bandas, `datos/analisis/<clave>.onda`) e inicio de voz (solo con stems; ojo: en instrumentales puede confundir un sintetizador con voz). **Marca sugerida** (`calcularSugerida` en `mezcladora.js`): 8 tiempos antes de la voz, solo si cae a ≥ 3 s; sin marca se ve punteada en la barra y la franja, y la tecla de marcar la acepta (otro toque = marcar donde va). Nunca se pone sola. Se analiza toda la biblioteca sola; el análisis sí corre con música sonando (CPU, segundos por canción), la separación normal no.
  - **Ojo Windows:** en `servicio.py` el hilo lector NO debe quedarse bloqueado leyendo la tubería (con un hilo bloqueado en ReadFile, cargar cualquier DLL nueva —numpy, torch— se congela). Por eso se usa PeekNamedPipe + os.read, y sys.stdin se reemplaza por uno vacío.
  - Entorno: Python 3.11, PyTorch 2.5.1 + CUDA 12.4, Demucs 4.0.1, ffmpeg de `imageio-ffmpeg` (versiones exactas en `preparador/requirements.txt`). En la GPU se separa en media precisión (fp16, autocast): 1.4× más rápido que fp32 y la diferencia es inaudible (51-64 dB); si da valores inválidos se repite en fp32. En la RTX 2050: una canción de 4 min ≈ 36 s en total (22 s separar, ~12 s guardar el Opus), ~620 MB de VRAM, ~2 MB por stem.
  - Demucs `htdemucs` (4 stems: voz, batería, bajo, otros) con `--segment 7` para caber en 4 GB de VRAM. El repo original está archivado desde enero 2025: fijar versión.
  - Opción de alta calidad para voz/instrumental: BS-RoFormer vía `audio-separator` (MIT, dar crédito a UVR).
  - Respaldo en CPU si falla CUDA (≈1.5× la duración de la canción).
- **Velocidad (hecho):** control deslizante por deck en la cabecera, ±16 % (doble clic = 0 %), botón KEY (keylock con `preservesPitch`, encendido por defecto, se recuerda por deck). Shift+↑/↓ mueve los dos decks a la vez (si uno llega al tope no se mueve ninguno, para no desempatarlos). La velocidad se queda al cargar otra canción (`defaultPlaybackRate`). El BPM mostrado es el real (BPM × velocidad); `d.bpm` sigue siendo el original (rejilla de pulsos). Tiempo restante y aviso de 30 s en segundos reales. Los stems corrigen su sincronía alrededor de la velocidad del deck; el desfase solo se mide a 0 %. Pendiente: con KEY apagado el tono cambia y el Camelot mostrado no lo refleja.
- **Sync (hecho):** `syncDeck` en `mezcladora.js`. El deck se iguala al otro: velocidad (con medio/doble tiempo, máx. ±16 %) y, si los dos suenan, pulsos (fuera del aire salta al pulso; al aire se acerca con ±3 % de velocidad). Luego queda **enganchado** (botón encendido) y corrige con toques de ±0.5 % si se separan más de 8 ms; se suelta al mover su velocidad, saltar en cualquier deck, pausar, cargar o presionar Sync otra vez. Corre en `setInterval` (sigue con la ventana minimizada). Medido comparando el audio real de los dos decks: pulsos a ±6 ms. **Ojo Chrome:** a velocidad 1 (o a menos de ~0.1 %) no estira el audio, y al empezar a estirarlo con `preservesPitch` el sonido se atrasa ~22 ms de verdad; por eso a velocidad normal los toques van sin keylock. Además `currentTime` tarda ~1 s en asentarse tras cambiar la velocidad.
- **Teatro (etapa 6, hecho: lista de escena y show):** `app/renderer/teatro.js`. Obras y escenas en SQLite (esquema v5): por escena inicio, fin (NULL = marca de la canción / final), entrada (s de fundido, 0 = de golpe), al terminar (`parar` | `siguiente` | `repetir`), volumen y nota; las marcas son de la escena, no de la canción. Crear obra desde la carpeta abierta, agregar arrastrando sobre la obra, reordenar desde el asa, todo se guarda al cambiar ("Guardado ✓"). Modo DJ/Teatro en la barra superior (se recuerda). En Teatro: Espacio = GO (la escena elegida entra en el deck contrario al de la escena que suena, en su inicio, con su volumen y su fundido; nunca pregunta "¿reemplazar?"), Shift+Espacio = parar (2 s, corta la cadena), Esc también corta la cadena. Vigilante con `setInterval` (no rAF: sigue con la ventana minimizada): "siguiente" lanza la siguiente para que su fundido termine en el fin; "parar" baja 2 s terminando en el fin. Escuchar una escena con sus botones A/B la carga en su inicio y liga el deck a ella: en Teatro, la tecla de marcar (R / F) pone su Inicio y con Shift su Fin; la barra del deck muestra inicio (amarillo) y fin (naranja). Probado de punta a punta controlando la app por CDP (`--remote-debugging-port`) con la salida en silencio.
- **Marcas y hot cues (etapa 4, hecho):** esquema v6: `canciones.marca` (inicio) y tabla `cues (cancion_id, n, tiempo)`; por id de canción, así sobreviven a mover o renombrar el archivo. Las marcas que estaban en `localStorage` (`mark:nombre|tamaño`) se pasaron solas una vez (`migrarMarcas`, bandera `cfg:marcasEnBase`); los archivos sueltos (fuera de la biblioteca) siguen en `localStorage` (`mark:` y `cues:`). Hot cues 1-4 por deck: vacío = se guarda donde va la canción, cuadrado al pulso más cercano; guardado = salta (en pausa se queda en pausa, suelta el Sync); Shift = volver a guardar; clic derecho = borrar. Se ven en el botón ("1 · 0:42"), en la barra y en la franja. **Ojo CSP:** nada de `style="..."` en HTML generado; posiciones con `element.style`.
- **Loop (etapa 4, hecho):** `app/renderer/looper.js` es un AudioWorklet por deck, entre las fuentes (original 0-1 + stems 2-9, 10 canales) y el resto de la cadena, así los stems se pueden tocar dentro del loop. Graba siempre los últimos 20 s; el loop (golpe más cercano, `d.loopLargo` tiempos, Shift = 1-2-4-8-16; acortar el que suena sí, alargarlo no) repite lo grabado con precisión de muestra y fundidos de 5 ms en las uniones. **No usar saltos de `currentTime` para loops:** en video dejan 80-170 ms de silencio por vuelta y en audio corren ~25 ms. Mientras repite, el reproductor (silenciado) salta al inicio en cada vuelta (la imagen se repite) y se mantiene cuadrado: el looper compara el audio de vivo con lo grabado (correlación, ±250 ms) y se corrige con la velocidad (hasta ±10 %, sin keylock a 0 %) o con otro salto (el retraso de arranque se aprende); solo se corrige con dos medidas que coinciden (la primera tras un salto suele ser falsa). Salir: si estaba cuadrado hace < 1.5 s, inmediato; si no, el looper sale solo cuando mide ≤ 4 ms (máx. 6 s, luego forzado). Medido comparando la salida real: ≤ 10 ms en 28 de 30 salidas. **Ojo Chrome:** `currentTime` puede equivocarse 70 ms o más justo tras un salto; entrar y salir del estirado del keylock mueve el retraso un rato después; sin keylock a velocidad 1 el audio pasa por un remuestreador (cambia un poco). Saltos, pausa, cambio de velocidad y cargar cortan el loop. Sync puede usar un deck en loop como referencia (`tiempoOido` = reloj del loop).
- **Stems en vivo (hecho):** un solo `stems.opus` de 8 canales (7.1) por canción → un solo decodificador, los stems nunca se desfasan entre sí. Canales: 0-1 voz · 2 bajo (mono) · 3 vacío (el LFE, Opus lo recorta a graves) · 4-5 batería · 6-7 melodía. En el deck, un `<audio>` aparte con los stems sigue al original (`<video>`): se alinea en cada `playing`/salto y corrige desvíos con ±3 % de velocidad. Un `<video>` con imagen entrega su audio ~1 cuadro tarde respecto a su `currentTime`: el desfase real se mide mientras suena (correlación cruzada por FFT en `app/renderer/correlacion.js`, un Web Worker) y se guarda por canción (`stoff:<clave>`). Mientras no se toque ningún stem suena el original. Kick (<120 Hz) y HiHat (>6 kHz) salen de la batería con filtros Linkwitz-Riley de 4.º orden. Acapella/Instrumental son modos que al quitarse regresan al estado anterior.

## Plan por etapas

- [x] **Prototipo** (ver "Estado actual").
- [x] **1. Base de escritorio:** Electron con el prototipo migrado, ventana de video automática en la pantalla externa, biblioteca SQLite con carpeta de música.
- [x] **1.5. Diseño nuevo:** pasar la interfaz a `diseno/Main.dc.html` (layout, colores, tipografías locales) y las teclas nuevas, antes de agregar stems.
- [x] **2. Stems con IA:** preparador Python, cola de preparación, botones de stems, filtro en vivo de respaldo para canciones no preparadas.
- [x] **3. Análisis:** BPM, tono (Camelot), forma de onda, detección de dónde empieza la voz para sugerir la marca de inicio, Sync.
- [ ] **4. Control fino:** 8 hot cues, loops, marca de salida, estilos de transición (mezcla larga, corte, filtro, eco de salida, loop y subida, cambio de voz), limitador en la salida principal.
- [ ] **5. Efectos y sonidos:** eco, reverb y filtro (un efecto por transición, en frases de 8/16/32 tiempos), efectos por stem, pads de efectos de sonido.
- [ ] **6. Temas y teatro:** lista de escena (modo show, una tecla lanza el siguiente), modo fondo musical, talkover manual, subidas/bajadas controladas, botón de pánico (Esc = fundido a silencio en 2 s).
- [ ] **7. Extras:** grabar la mezcla, sugerencias por tono compatible, texto en pantalla, visualizaciones, medidor de espacio y resolución de cada video en la biblioteca.

## Pendientes (anotados para no olvidarlos)

- **Guardar el Opus tarda 10-14 s** por canción: se puede recortar (nivel de compresión), cuidando la calidad.
- **Teclas para "Agregar carpeta", "Actualizar biblioteca", "Preparar carpeta" y cambiar de categoría/carpeta** → pendiente decidir (por ahora solo mouse).
- **Importar marcas del prototipo** (están en el `localStorage` de Chrome, origen localhost) → al final, solo si hacen falta: exportarlas desde Chrome a un archivo e importarlo.
