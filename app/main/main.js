'use strict';
// Proceso principal de la Mezcladora Personal: crea las ventanas y aplica las protecciones en vivo.
const { app, BrowserWindow, Menu, dialog, session, shell, protocol, net, screen, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { Readable } = require('node:stream');
const { pathToFileURL } = require('node:url');
const biblioteca = require('./biblioteca');
const preparador = require('./preparador');
const config = require('./config');
const espacio = require('./espacio');

const DEV = !app.isPackaged;
const APP_DIR = path.resolve(__dirname, '..');
// Las páginas se sirven como app://mezcladora/... para que la mezcladora y la ventana de video
// compartan origen (la mezcladora le pasa la imagen de los decks directamente)
const ORIGEN = 'app://mezcladora';
const URL_VIDEO = `${ORIGEN}/video/index.html`;
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; media-src 'self' blob: mediastream:; img-src 'self' data: blob:";
// Datos locales (biblioteca, stems): en desarrollo la carpeta datos/ del proyecto; instalada, la del usuario
const CARPETA_DATOS = DEV ? path.resolve(APP_DIR, '..', 'datos') : path.join(app.getPath('userData'), 'datos');
const TIPOS_MEDIO = {
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.m4a': 'audio/mp4',
  '.aac': 'audio/aac', '.flac': 'audio/flac', '.opus': 'audio/ogg', '.mp4': 'video/mp4', '.m4v': 'video/mp4',
  '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.ogv': 'video/ogg',
};

let win = null;       // mezcladora
let carpetaStems = null; // se lee de datos/config.json
let videoWin = null;  // salida de video (segunda pantalla)
let estadoVideo = { conectada: false, nombre: '', ancho: 0, alto: 0 };
let videoEn = null;   // id de la pantalla donde está la ventana de video

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

// Solo una mezcladora abierta a la vez (dos instancias pelearían por las salidas de audio)
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(arrancar);
}

function arrancar() {
  // Sin menú: evita atajos como Ctrl+R (recargar cortaría la música) y que Alt robe el foco
  Menu.setApplicationMenu(null);

  // Permisos: solo micrófono/medios (para ver los nombres de las salidas de audio) y pantalla completa
  const PERMITIDOS = new Set(['media', 'speaker-selection', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((_wc, permiso, cb) => cb(PERMITIDOS.has(permiso)));
  session.defaultSession.setPermissionCheckHandler((_wc, permiso) => PERMITIDOS.has(permiso));

  // Configuración: la carpeta de stems se puede cambiar desde la app
  config.cargar(CARPETA_DATOS, { carpetaStems: path.join(CARPETA_DATOS, 'stems') });
  carpetaStems = config.obtener('carpetaStems');

  try {
    biblioteca.abrir(CARPETA_DATOS);
  } catch (err) {
    dialog.showErrorBox('Mezcladora Personal', `No se pudo abrir la biblioteca:
${err.message}

La mezcladora funciona igual cargando canciones por arrastre.`);
  }

  // app://mezcladora/<ruta> → archivos dentro de app/, nunca fuera
  // app://mezcladora/medio/<id> → canción de la biblioteca (mismo origen: el audio pasa por Web Audio sin bloqueos)
  protocol.handle('app', async req => {
    try {
      const u = new URL(req.url);
      if (u.host !== 'mezcladora') return new Response('No encontrado', { status: 404 });
      const medio = /^\/medio\/(\d+)$/.exec(u.pathname);
      if (medio) return await servirMedio(medio[1], req);
      // app://mezcladora/onda/<clave> → forma de onda analizada
      const onda = /^\/onda\/([0-9a-f]{16})$/.exec(u.pathname);
      if (onda) return await servirArchivo(path.join(CARPETA_DATOS, 'analisis', `${onda[1]}.onda`), req);
      // app://mezcladora/stems/<clave>/<archivo>.opus → stems preparados (solo nombres conocidos)
      const stem = /^\/stems\/([0-9a-f]{16})\/(stems|prueba8)\.opus$/.exec(u.pathname);
      if (stem) return await servirArchivo(path.join(carpetaStems, stem[1], `${stem[2]}.opus`), req);
      const archivo = path.resolve(APP_DIR, '.' + decodeURIComponent(u.pathname));
      if (!archivo.startsWith(APP_DIR + path.sep)) return new Response('Prohibido', { status: 403 });
      const r = await net.fetch(pathToFileURL(archivo).toString());
      if (!archivo.endsWith('.html')) return r;
      // La política de contenido también va como encabezado (la etiqueta <meta> sola deja avisos de Electron)
      const headers = new Headers(r.headers);
      headers.set('Content-Security-Policy', CSP);
      return new Response(r.body, { status: r.status, headers });
    } catch {
      return new Response('No encontrado', { status: 404 });
    }
  });

  ipcMain.handle('biblioteca:canciones', () => conBiblioteca(() => biblioteca.canciones(), []));
  ipcMain.handle('biblioteca:carpetas', () => conBiblioteca(() => biblioteca.carpetas(), []));
  ipcMain.handle('biblioteca:escanear', () => escanearYAvisar(false));
  ipcMain.handle('biblioteca:agregarCarpeta', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Agregar carpeta de música', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    const res = await conBiblioteca(() => biblioteca.agregarCarpeta(r.filePaths[0]), null);
    vigilarCarpetas();
    return res;
  });
  ipcMain.handle('biblioteca:guardarInfo', (_e, id, info) => conBiblioteca(() => biblioteca.guardarInfo(id, info || {}), null));
  ipcMain.handle('biblioteca:editarNombre', (_e, id, datos) => conBiblioteca(() => biblioteca.editarNombre(id, datos), null));
  // Marca de inicio y hot cues (etapa 4)
  ipcMain.handle('biblioteca:guardarMarca', (_e, id, t) => conBiblioteca(() => biblioteca.guardarMarca(id, t), false));
  ipcMain.handle('biblioteca:importarMarcas', (_e, lista) => conBiblioteca(() => biblioteca.importarMarcas(lista), null));
  ipcMain.handle('biblioteca:cues', (_e, id) => conBiblioteca(() => biblioteca.cues(id), []));
  ipcMain.handle('biblioteca:guardarCue', (_e, id, n, t) => conBiblioteca(() => biblioteca.guardarCue(id, n, t), false));
  // Teatro: obras y sus escenas
  const lista = v => (Array.isArray(v) ? v : []);
  ipcMain.handle('obras:lista', () => conBiblioteca(() => biblioteca.obras(), []));
  ipcMain.handle('obras:crear', (_e, nombre, ids) => conBiblioteca(() => biblioteca.crearObra(nombre, lista(ids)), null));
  ipcMain.handle('obras:renombrar', (_e, id, nombre) => conBiblioteca(() => biblioteca.renombrarObra(id, nombre), null));
  ipcMain.handle('obras:borrar', (_e, id) => conBiblioteca(() => biblioteca.borrarObra(id), false));
  ipcMain.handle('obras:escenas', (_e, id) => conBiblioteca(() => biblioteca.escenas(id), null));
  ipcMain.handle('obras:agregar', (_e, id, ids) => conBiblioteca(() => biblioteca.agregarEscenas(id, lista(ids)), 0));
  ipcMain.handle('obras:editarEscena', (_e, id, campos) => conBiblioteca(() => biblioteca.editarEscena(id, campos || {}), null));
  ipcMain.handle('obras:ordenar', (_e, id, ids) => conBiblioteca(() => biblioteca.ordenarEscenas(id, lista(ids)), false));
  ipcMain.handle('obras:quitarEscena', (_e, id) => conBiblioteca(() => biblioteca.quitarEscena(id), false));

  // Preparador de stems (Python en segundo plano)
  preparador.iniciar({
    carpetaPreparador: path.resolve(APP_DIR, '..', 'preparador'),
    carpetaStems,
    carpetaAnalisis: path.join(CARPETA_DATOS, 'analisis'),
    avisar,
  });
  vigilarCarpetas();
  ipcMain.handle('preparador:estado', () => preparador.estado());
  ipcMain.handle('preparador:encolar', (_e, ids, urgente) => conBiblioteca(() => preparador.encolar(Array.isArray(ids) ? ids : [ids], urgente === true), 0));
  ipcMain.handle('preparador:cancelar', (_e, id) => conBiblioteca(() => preparador.cancelar(id), false));
  ipcMain.on('preparador:musica', (_e, sonando) => preparador.alCambiarMusica(sonando));

  // Espacio de los stems
  ipcMain.handle('espacio:resumen', () => conBiblioteca(() => espacio.resumen(carpetaStems), null));
  ipcMain.handle('espacio:borrar', (_e, claves, enUso) =>
    conBiblioteca(() => espacio.borrar(carpetaStems, Array.isArray(claves) ? claves : [], new Set(enUso || [])), null));
  ipcMain.handle('espacio:cambiarCarpeta', async () => {
    if (preparador.ocupado()) return { error: 'Espera a que termine la canción que se está preparando.' };
    const r = await dialog.showOpenDialog(win, { title: 'Carpeta para los stems', defaultPath: carpetaStems, properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    const nueva = path.resolve(r.filePaths[0]);
    try {
      const { movidas } = await espacio.mover(carpetaStems, nueva);
      carpetaStems = nueva;
      config.poner('carpetaStems', nueva);
      preparador.usarCarpetaStems(nueva);
      return { carpeta: nueva, movidas, libreGb: await espacio.gb(nueva) };
    } catch (err) {
      return { error: `No se pudo usar esa carpeta: ${err.message}` };
    }
  });

  ipcMain.handle('video:estado', () => estadoVideo);
  ipcMain.handle('video:recolocar', () => { colocarVideo(true); return estadoVideo; });

  // Windows suele mandar varios avisos seguidos al conectar una pantalla: esperamos a que se calme
  let espera;
  const alCambiarPantallas = () => { clearTimeout(espera); espera = setTimeout(() => colocarVideo(true), 400); };
  screen.on('display-added', alCambiarPantallas);
  screen.on('display-removed', alCambiarPantallas);
  screen.on('display-metrics-changed', alCambiarPantallas);

  crearVentana();
}

function crearVentana() {
  win = new BrowserWindow({
    width: 1400,
    height: 860,
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: '#0D0F12',
    title: 'Mezcladora Personal',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Las transiciones y el parpadeo siguen corriendo aunque la ventana esté minimizada o tapada
      backgroundThrottling: false,
      // El audio arranca sin esperar un clic
      autoplayPolicy: 'no-user-gesture-required',
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.loadURL(`${ORIGEN}/renderer/index.html`);

  // La única ventana que la mezcladora puede abrir es la salida de video. Cualquier enlace web va al navegador.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url === URL_VIDEO) {
      // Si la mezcladora se recargó, la ventana vieja ya no recibe imagen: la reemplazamos
      if (videoWin && !videoWin.isDestroyed()) videoWin.destroy();
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          title: 'Salida de video',
          show: false,
          frame: false,
          // Nunca toma el teclado: aunque le des clic, las teclas siguen yendo a la mezcladora
          focusable: false,
          skipTaskbar: true,
          backgroundColor: '#000000',
          webPreferences: { backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
        },
      };
    }
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('did-create-window', (ventana, { url }) => {
    if (url !== URL_VIDEO) return;
    videoWin = ventana;
    // Mientras la mezcladora siga abierta, la ventana de video no se cierra (solo se oculta)
    ventana.on('close', e => { if (win && !win.isDestroyed()) { e.preventDefault(); ventana.hide(); } });
    ventana.on('closed', () => { if (videoWin === ventana) videoWin = null; });
    // Solo puede cargar su propia página (window.open navega desde about:blank, eso sí se permite)
    ventana.webContents.on('will-navigate', (e, destino) => { if (destino !== URL_VIDEO) e.preventDefault(); });
    ventana.webContents.once('did-finish-load', () => colocarVideo(true));
  });

  // Nunca navegar fuera de la mezcladora (p. ej. al soltar un archivo fuera de un deck)
  win.webContents.on('will-navigate', e => e.preventDefault());

  // Aviso al cerrar con música sonando: la página bloquea el cierre (beforeunload) y aquí preguntamos
  win.webContents.on('will-prevent-unload', e => {
    const r = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['Seguir mezclando', 'Cerrar de todos modos'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      title: 'Mezcladora Personal',
      message: 'Hay música sonando.',
      detail: '¿Seguro que quieres cerrar la mezcladora?',
    });
    if (r === 1) e.preventDefault(); // ignora el bloqueo y cierra
  });

  // Si la página se cae, ofrecer recargarla en vez de dejar la ventana en blanco
  win.webContents.on('render-process-gone', (_e, info) => {
    if (info.reason === 'clean-exit') return;
    const r = dialog.showMessageBoxSync(win, {
      type: 'error',
      buttons: ['Recargar', 'Cerrar'],
      defaultId: 0,
      title: 'Mezcladora Personal',
      message: 'La mezcladora dejó de responder.',
      detail: `Motivo: ${info.reason}`,
    });
    if (r === 0) win.reload(); else win.destroy();
  });

  // Herramientas de desarrollo solo en desarrollo, con F12 (no choca con ninguna tecla de la mezcladora)
  if (DEV) {
    win.webContents.on('before-input-event', (_e, input) => {
      if (input.type === 'keyDown' && input.code === 'F12') win.webContents.toggleDevTools();
    });
  }

  // Si la mezcladora se mueve a otra pantalla, la de video puede tener que cambiar
  win.on('moved', () => colocarVideo());

  win.on('closed', () => {
    win = null;
    if (videoWin && !videoWin.isDestroyed()) videoWin.destroy();
  });
}

// ---------- Salida de video en la segunda pantalla ----------

// La pantalla externa es cualquiera donde NO esté la mezcladora (así funciona aunque el proyector sea la "principal")
function pantallaExterna() {
  const todas = screen.getAllDisplays();
  if (todas.length < 2) return null;
  const actual = win && !win.isDestroyed() ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay();
  return todas.find(d => d.id !== actual.id) || null;
}

// forzar = volver a colocarla aunque ya esté en esa pantalla (al conectar/desconectar o al pedirlo)
function colocarVideo(forzar = false) {
  if (!videoWin || videoWin.isDestroyed()) return;
  const ext = pantallaExterna();
  if (!forzar && (ext?.id ?? null) === videoEn) return; // nada cambió: no hacer parpadear el proyector
  videoEn = ext?.id ?? null;
  const antes = estadoVideo;

  if (ext) {
    // Regla: el video solo se ve en la segunda pantalla, a pantalla completa
    if (videoWin.isFullScreen()) videoWin.setFullScreen(false);
    // Dos veces: Windows ajusta mal el tamaño al pasar entre pantallas con distinta escala
    videoWin.setBounds(ext.bounds);
    videoWin.setBounds(ext.bounds);
    videoWin.setFullScreen(true);
    videoWin.showInactive(); // sin quitarle el foco a la mezcladora
    estadoVideo = {
      conectada: true,
      nombre: ext.label || 'Pantalla externa',
      ancho: Math.round(ext.size.width * ext.scaleFactor),
      alto: Math.round(ext.size.height * ext.scaleFactor),
    };
  } else {
    // Sin segunda pantalla, la imagen no se muestra en la laptop
    videoWin.hide();
    estadoVideo = { conectada: false, nombre: '', ancho: 0, alto: 0 };
  }

  if (antes.conectada !== estadoVideo.conectada || antes.nombre !== estadoVideo.nombre) {
    if (win && !win.isDestroyed()) win.webContents.send('video:estado', estadoVideo);
  }
}

// ---------- Biblioteca ----------
function avisar(canal, datos) { if (win && !win.isDestroyed()) win.webContents.send(canal, datos); }

// Vigilante: la biblioteca se entera sola de lo que cambia en las carpetas (como el Explorador).
// Cualquier cambio programa una revisión 1.5 s después (agrupa los cambios de una copia o un movimiento).
let vigilantes = [], vigiladas = '', esperaEscaneo = null;
function vigilarCarpetas() {
  let ks = [];
  try { ks = biblioteca.carpetas().filter(k => k.existe); } catch { return; }
  const clave = ks.map(k => k.ruta).join('|');
  if (clave === vigiladas && vigilantes.length) return;
  vigilantes.forEach(w => { try { w.close(); } catch {} });
  vigilantes = []; vigiladas = clave;
  for (const k of ks) {
    try {
      const w = fs.watch(k.ruta, { recursive: true }, () => programarEscaneo(1500));
      w.on('error', () => { vigiladas = ''; programarEscaneo(3000); }); // p. ej. borraron la carpeta
      vigilantes.push(w);
    } catch (err) { console.error('No se pudo vigilar', k.ruta, err.message); }
  }
}
function programarEscaneo(ms) {
  clearTimeout(esperaEscaneo);
  esperaEscaneo = setTimeout(() => escanearYAvisar(true), ms);
}
// Revisa las carpetas; si algo cambió avisa a la interfaz (salvo cuando ella misma lo pidió) y despierta al
// preparador para que analice lo nuevo y le prepare los stems
async function escanearYAvisar(avisarInterfaz) {
  const r = await conBiblioteca(() => biblioteca.escanear(), null);
  if (!r) return null;
  if (avisarInterfaz && (r.nuevas || r.movidas || r.faltan || r.volvieron)) avisar('biblioteca:cambio', r);
  if (r.copiando) programarEscaneo(4000); // hay archivos copiándose: se revisan cuando terminen
  vigilarCarpetas();                      // por si apareció o desapareció una carpeta
  preparador.encolarAutomaticas();        // lo nuevo entra a la cola de stems (y se despierta al preparador)
  return r;
}

// Si la base falla, la mezcladora sigue funcionando (por arrastre); nunca tirar la app por la biblioteca
async function conBiblioteca(fn, siFalla) {
  try { return await fn(); }
  catch (err) { console.error('Biblioteca:', err); return siFalla; }
}

// Sirve un archivo de la biblioteca con soporte de rangos (para poder adelantar en videos largos)
async function servirMedio(id, req) {
  const ruta = biblioteca.rutaDe(id);
  if (!ruta) return new Response('No encontrado', { status: 404 });
  return servirArchivo(ruta, req);
}

async function servirArchivo(ruta, req) {
  let st;
  try { st = await fs.promises.stat(ruta); } catch { return new Response('No encontrado', { status: 404 }); }
  const tipo = TIPOS_MEDIO[path.extname(ruta).toLowerCase()] || 'application/octet-stream';
  const total = st.size;
  const rango = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') || '');

  if (!rango) {
    return new Response(Readable.toWeb(fs.createReadStream(ruta)), {
      status: 200,
      headers: { 'Content-Type': tipo, 'Content-Length': String(total), 'Accept-Ranges': 'bytes' },
    });
  }
  let inicio, fin;
  if (rango[1] === '') { inicio = Math.max(0, total - Number(rango[2])); fin = total - 1; } // bytes=-N (últimos N)
  else { inicio = Number(rango[1]); fin = rango[2] === '' ? total - 1 : Math.min(Number(rango[2]), total - 1); }
  if (!(inicio <= fin) || inicio >= total) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
  }
  return new Response(Readable.toWeb(fs.createReadStream(ruta, { start: inicio, end: fin })), {
    status: 206,
    headers: {
      'Content-Type': tipo,
      'Content-Length': String(fin - inicio + 1),
      'Content-Range': `bytes ${inicio}-${fin}/${total}`,
      'Accept-Ranges': 'bytes',
    },
  });
}

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { preparador.detener(); biblioteca.cerrar(); });
