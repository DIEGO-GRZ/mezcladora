'use strict';
// Biblioteca de canciones en SQLite (node:sqlite, integrado en Electron: no hay que compilar nada).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { separar } = require('./nombres');

const AUDIO = new Set(['.mp3', '.wav', '.ogg', '.oga', '.m4a', '.aac', '.flac', '.opus']);
const VIDEO = new Set(['.mp4', '.m4v', '.webm', '.mov', '.mkv', '.ogv']);

let db = null;

function abrir(carpetaDatos) {
  fs.mkdirSync(carpetaDatos, { recursive: true });
  const archivo = path.join(carpetaDatos, 'biblioteca.sqlite');
  db = new DatabaseSync(archivo);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  // Antes de cambiar el esquema de una base que ya tiene datos, se guarda una copia
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version > 0 && version < VERSION) {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    fs.copyFileSync(archivo, path.join(carpetaDatos, `biblioteca.antes-v${VERSION}.sqlite`));
  }
  migrar();
  unirCarpetas(); // carpetas agregadas una dentro de otra → una sola raíz, como el Explorador
  // Si la app se cerró a media preparación, esa canción vuelve a la cola
  db.prepare("UPDATE canciones SET stems = 'cola' WHERE stems = 'preparando'").run();
}

const VERSION = 6; // versión actual del esquema

// Cada versión del esquema es un paso; así las bases viejas se actualizan sin perder datos
function migrar() {
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version < 1) {
    db.exec(`
      CREATE TABLE carpetas (
        id    INTEGER PRIMARY KEY,
        ruta  TEXT NOT NULL UNIQUE
      );
      CREATE TABLE canciones (
        id          INTEGER PRIMARY KEY,
        carpeta_id  INTEGER NOT NULL REFERENCES carpetas(id) ON DELETE CASCADE,
        ruta        TEXT NOT NULL UNIQUE,
        nombre      TEXT NOT NULL,          -- nombre del archivo con extensión
        tipo        TEXT NOT NULL,          -- 'audio' | 'video' (por extensión)
        tamano      INTEGER NOT NULL,
        modificado  INTEGER NOT NULL,       -- ms
        duracion    REAL,                   -- se llena al cargarla en un deck
        ancho       INTEGER,
        alto        INTEGER,
        falta       INTEGER NOT NULL DEFAULT 0,  -- 1 = el archivo ya no está (se conserva por sus datos)
        agregada    INTEGER NOT NULL
      );
      CREATE INDEX canciones_carpeta ON canciones(carpeta_id);
      PRAGMA user_version = 1;
    `);
  }
  if (version < 2) {
    // Título y artista separados del nombre del archivo; nombre_manual = 1 si el usuario los corrigió
    db.exec('BEGIN');
    try {
      db.exec(`
        ALTER TABLE canciones ADD COLUMN titulo TEXT;
        ALTER TABLE canciones ADD COLUMN artista TEXT;
        ALTER TABLE canciones ADD COLUMN nombre_manual INTEGER NOT NULL DEFAULT 0;
      `);
      const poner = db.prepare('UPDATE canciones SET titulo = ?, artista = ?, alto = COALESCE(alto, ?) WHERE id = ?');
      for (const f of db.prepare('SELECT id, nombre FROM canciones').all()) {
        const n = separar(f.nombre);
        poner.run(n.titulo, n.artista, n.alto, f.id);
      }
      db.exec('PRAGMA user_version = 2; COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  if (version < 3) {
    // Estado de los stems: NULL (sin preparar) | 'cola' | 'preparando' | 'listo' | 'error'
    db.exec(`
      BEGIN;
      ALTER TABLE canciones ADD COLUMN stems TEXT;
      ALTER TABLE canciones ADD COLUMN stems_info TEXT;     -- JSON: estadísticas o mensaje de error
      ALTER TABLE canciones ADD COLUMN stems_orden INTEGER; -- cuándo entró a la cola
      PRAGMA user_version = 3;
      COMMIT;
    `);
  }
  if (version < 4) {
    // Análisis (etapa 3). analisis: NULL = pendiente (se hace solo) | 'listo' | 'error'
    db.exec(`
      BEGIN;
      ALTER TABLE canciones ADD COLUMN bpm REAL;
      ALTER TABLE canciones ADD COLUMN primer_beat REAL;   -- segundos: dónde cae el primer pulso de la rejilla
      ALTER TABLE canciones ADD COLUMN tono TEXT;          -- 'Am', 'F#'
      ALTER TABLE canciones ADD COLUMN camelot TEXT;       -- '8A', '2B'
      ALTER TABLE canciones ADD COLUMN inicio_voz REAL;    -- segundos (solo con stems)
      ALTER TABLE canciones ADD COLUMN analisis TEXT;
      ALTER TABLE canciones ADD COLUMN analisis_info TEXT;
      PRAGMA user_version = 4;
      COMMIT;
    `);
  }
  if (version < 5) {
    // Teatro: obras con su lista de escenas. Las marcas son de la escena, no de la canción
    // (la misma canción puede estar en dos escenas con puntos distintos).
    db.exec(`
      BEGIN;
      CREATE TABLE obras (
        id      INTEGER PRIMARY KEY,
        nombre  TEXT NOT NULL,
        creada  INTEGER NOT NULL
      );
      CREATE TABLE escenas (
        id          INTEGER PRIMARY KEY,
        obra_id     INTEGER NOT NULL REFERENCES obras(id) ON DELETE CASCADE,
        orden       INTEGER NOT NULL,
        cancion_id  INTEGER NOT NULL REFERENCES canciones(id) ON DELETE CASCADE,
        inicio      REAL,                            -- s; NULL = la marca de inicio de la canción (o 0)
        fin         REAL,                            -- s; NULL = hasta que termine la canción
        entrada     REAL NOT NULL DEFAULT 3,         -- s de fundido al entrar (0 = de golpe)
        al_fin      TEXT NOT NULL DEFAULT 'parar',   -- 'parar' | 'siguiente' | 'repetir'
        volumen     REAL NOT NULL DEFAULT 1,         -- 0..1
        nota        TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX escenas_obra ON escenas(obra_id, orden);
      PRAGMA user_version = 5;
      COMMIT;
    `);
  }
  if (version < 6) {
    // Etapa 4: marca de inicio (antes en localStorage, por nombre|tamaño) y hot cues, por canción.
    // Al ser de la canción (id), sobreviven aunque el archivo se mueva o se renombre.
    db.exec(`
      BEGIN;
      ALTER TABLE canciones ADD COLUMN marca REAL;          -- s; NULL = sin marca
      CREATE TABLE cues (
        cancion_id  INTEGER NOT NULL REFERENCES canciones(id) ON DELETE CASCADE,
        n           INTEGER NOT NULL CHECK (n BETWEEN 1 AND 8),
        tiempo      REAL NOT NULL,
        PRIMARY KEY (cancion_id, n)
      );
      PRAGMA user_version = 6;
      COMMIT;
    `);
  }
}

// existe = la carpeta está en el disco (si no, el árbol la esconde cuando ya no tiene canciones)
function carpetas() {
  return db.prepare('SELECT id, ruta FROM carpetas ORDER BY ruta').all().map(k => ({ ...k, existe: fs.existsSync(k.ruta) }));
}

// Comparación de rutas como Windows: sin distinguir mayúsculas
const rutaClave = r => path.resolve(r).toLowerCase();
const estaDentro = (hija, madre) => {
  const h = rutaClave(hija), m = rutaClave(madre);
  return h === m || h.startsWith(m.endsWith(path.sep) ? m : m + path.sep);
};

// La biblioteca refleja el Explorador: si una carpeta agregada está dentro de otra, sus canciones pasan a la de
// afuera (con todos sus datos) y la de adentro deja de ser raíz; en el árbol queda como subcarpeta.
function unirCarpetas() {
  const ks = db.prepare('SELECT id, ruta FROM carpetas').all().sort((a, b) => a.ruta.length - b.ruta.length);
  const mover = db.prepare('UPDATE canciones SET carpeta_id = ? WHERE carpeta_id = ?');
  const quitar = db.prepare('DELETE FROM carpetas WHERE id = ?');
  let n = 0;
  db.exec('BEGIN');
  try {
    const raices = [];
    for (const k of ks) {
      const madre = raices.find(r => estaDentro(k.ruta, r.ruta));
      if (!madre) { raices.push(k); continue; }
      mover.run(madre.id, k.id);  // primero las canciones: borrar la carpeta borraría sus canciones (CASCADE)
      quitar.run(k.id);
      n++;
    }
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  return n;
}

// → { id, sub, yaEstaba, unidas }: sub = subcarpeta a abrir si la elegida ya estaba dentro de otra
function agregarCarpeta(ruta) {
  const r = path.resolve(ruta);
  const madre = carpetas().find(k => estaDentro(r, k.ruta));
  if (madre) return { id: madre.id, sub: path.relative(madre.ruta, r), yaEstaba: true, unidas: 0 };
  const id = Number(db.prepare('INSERT INTO carpetas (ruta) VALUES (?)').run(r).lastInsertRowid);
  return { id, sub: '', yaEstaba: false, unidas: unirCarpetas() };
}

function canciones() {
  return db.prepare(`
    SELECT c.id, c.nombre, c.titulo, c.artista, c.nombre_manual, c.tipo, c.tamano, c.duracion, c.ancho, c.alto, c.falta,
           c.stems, c.stems_info, c.bpm, c.primer_beat, c.tono, c.camelot, c.inicio_voz, c.analisis, c.marca,
           c.carpeta_id, k.ruta AS carpeta, c.ruta
    FROM canciones c JOIN carpetas k ON k.id = c.carpeta_id
    ORDER BY c.falta, COALESCE(NULLIF(c.artista, ''), c.titulo) COLLATE NOCASE, c.titulo COLLATE NOCASE
  `).all().map(({ ruta, ...c }) => ({
    ...c,
    clave: claveStems(c.nombre, c.tamano), // carpeta de sus stems
    // Subcarpeta dentro de su carpeta de la biblioteca ('' = suelta en la raíz), para el árbol de carpetas
    subcarpeta: path.relative(c.carpeta, path.dirname(ruta)).replace(/\//g, '\\'),
  }));
}

// Solo se sirven archivos que están en la biblioteca (nunca una ruta arbitraria)
function rutaDe(id) {
  const fila = db.prepare('SELECT ruta FROM canciones WHERE id = ? AND falta = 0').get(Number(id));
  return fila ? fila.ruta : null;
}

// Corrección a mano de título y artista (no toca el archivo). Sin datos = volver a lo automático.
function editarNombre(id, datos) {
  const fila = db.prepare('SELECT nombre FROM canciones WHERE id = ?').get(Number(id));
  if (!fila) return null;
  const t = String(datos?.titulo ?? '').trim().slice(0, 300);
  const a = String(datos?.artista ?? '').trim().slice(0, 300);
  if (!t) {
    const n = separar(fila.nombre);
    db.prepare('UPDATE canciones SET titulo = ?, artista = ?, nombre_manual = 0 WHERE id = ?').run(n.titulo, n.artista, Number(id));
    return { titulo: n.titulo, artista: n.artista, nombre_manual: 0 };
  }
  db.prepare('UPDATE canciones SET titulo = ?, artista = ?, nombre_manual = 1 WHERE id = ?').run(t, a, Number(id));
  return { titulo: t, artista: a, nombre_manual: 1 };
}

function guardarInfo(id, { duracion, ancho, alto }) {
  const num = v => (Number.isFinite(v) && v > 0 ? v : null);
  db.prepare(`UPDATE canciones SET duracion = COALESCE(?, duracion), ancho = COALESCE(?, ancho), alto = COALESCE(?, alto) WHERE id = ?`)
    .run(num(duracion), num(ancho) && Math.round(ancho), num(alto) && Math.round(alto), Number(id));
}

// Recorre las carpetas (con subcarpetas) y deja la biblioteca igual que el disco:
// - lo nuevo se agrega;
// - un archivo movido o renombrado en el Explorador se reconoce (mismo nombre y tamaño, o mismo tamaño y fecha)
//   y conserva su análisis, stems, marcas y escenas de teatro;
// - lo que ya no está se marca como faltante (la interfaz no lo muestra; si vuelve, recupera sus datos).
// Si falta la carpeta entera y su disco no está conectado (p. ej. una USB), no se toca nada.
// Un archivo que se está copiando todavía (Windows lo tiene ocupado) se deja para la siguiente revisión.
// Lee el disco de forma asíncrona para no trabar la mezcladora mientras suena música.
let cadenaEscaneo = Promise.resolve();
function escanear() {
  const p = cadenaEscaneo.then(escanearAhora); // nunca dos revisiones a la vez
  cadenaEscaneo = p.catch(() => {});
  return p;
}

async function ocupadoPorCopia(ruta) {
  try { const fh = await fs.promises.open(ruta, 'r+'); await fh.close(); return false; }
  catch (err) { return err.code === 'EBUSY'; }
}

async function escanearAhora() {
  const resumen = { nuevas: 0, movidas: 0, faltan: 0, volvieron: 0, copiando: 0, carpetasNoEncontradas: [] };
  const conocidas = new Map(db.prepare('SELECT id, ruta FROM canciones').all().map(f => [f.ruta, f.id]));
  const revisadas = [];   // carpetas cuyo contenido se conoce (existen, o desaparecieron de un disco conectado)
  const encontrados = [];
  for (const carpeta of carpetas()) {
    let archivos;
    try {
      archivos = await fs.promises.readdir(carpeta.ruta, { recursive: true, withFileTypes: true });
    } catch {
      resumen.carpetasNoEncontradas.push(carpeta.ruta);
      // Disco conectado pero la carpeta ya no está (la borraron o la movieron): sus canciones faltan
      if (fs.existsSync(path.parse(carpeta.ruta).root)) revisadas.push(carpeta.id);
      continue;
    }
    revisadas.push(carpeta.id);
    for (const a of archivos) {
      if (!a.isFile()) continue;
      const ext = path.extname(a.name).toLowerCase();
      const tipo = VIDEO.has(ext) ? 'video' : AUDIO.has(ext) ? 'audio' : null;
      if (!tipo) continue;
      const ruta = path.join(a.parentPath ?? a.path, a.name);
      try {
        const st = await fs.promises.stat(ruta);
        if (!conocidas.has(ruta) && await ocupadoPorCopia(ruta)) { resumen.copiando++; continue; }
        encontrados.push({ carpeta: carpeta.id, ruta, nombre: a.name, tipo, tamano: st.size, modificado: Math.round(st.mtimeMs) });
      } catch {} // el archivo desapareció entre leer la carpeta y revisarlo
    }
  }

  const insertar = db.prepare(`
    INSERT INTO canciones (carpeta_id, ruta, nombre, tipo, tamano, modificado, agregada, titulo, artista, alto)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  // Al actualizar una canción que ya estaba no se tocan título/artista (pueden estar corregidos a mano)
  const actualizar = db.prepare('UPDATE canciones SET carpeta_id = ?, tamano = ?, modificado = ?, tipo = ?, falta = 0 WHERE id = ?');
  const mudar = db.prepare('UPDATE canciones SET carpeta_id = ?, ruta = ?, nombre = ?, tipo = ?, modificado = ?, falta = 0 WHERE id = ?');
  const renombrar = db.prepare('UPDATE canciones SET titulo = ?, artista = ? WHERE id = ? AND nombre_manual = 0');
  const marcarFalta = db.prepare('UPDATE canciones SET falta = 1 WHERE id = ? AND falta = 0');

  db.exec('BEGIN');
  try {
    const filas = db.prepare('SELECT id, carpeta_id, ruta, nombre, tamano, modificado, falta FROM canciones').all();
    const porRuta = new Map(filas.map(f => [f.ruta, f]));
    const vistas = new Set(encontrados.map(e => e.ruta));
    const revisada = new Set(revisadas);
    // Las que ya no están en su lugar pueden ser un archivo movido o renombrado
    const sueltas = filas.filter(f => !vistas.has(f.ruta) && (revisada.has(f.carpeta_id) || f.falta));
    const porNombre = new Map(), porFecha = new Map();
    for (const f of sueltas) {
      const kn = `${f.nombre}|${f.tamano}`, kf = `${f.tamano}|${f.modificado}`;
      if (!porNombre.has(kn)) porNombre.set(kn, []); porNombre.get(kn).push(f);
      if (!porFecha.has(kf)) porFecha.set(kf, []); porFecha.get(kf).push(f);
    }
    const usadas = new Set();
    const tomar = lista => { const f = lista?.find(x => !usadas.has(x.id)); if (f) usadas.add(f.id); return f; };

    for (const e of encontrados) {
      const ya = porRuta.get(e.ruta);
      if (ya) {
        if (ya.falta) resumen.volvieron++;
        actualizar.run(e.carpeta, e.tamano, e.modificado, e.tipo, ya.id);
        continue;
      }
      const antes = tomar(porNombre.get(`${e.nombre}|${e.tamano}`)) || tomar(porFecha.get(`${e.tamano}|${e.modificado}`));
      if (antes) {
        mudar.run(e.carpeta, e.ruta, e.nombre, e.tipo, e.modificado, antes.id);
        if (antes.nombre !== e.nombre) { const n = separar(e.nombre); renombrar.run(n.titulo, n.artista, antes.id); }
        resumen.movidas++;
        continue;
      }
      const n = separar(e.nombre);
      insertar.run(e.carpeta, e.ruta, e.nombre, e.tipo, e.tamano, e.modificado, Date.now(), n.titulo, n.artista, n.alto);
      resumen.nuevas++;
    }
    for (const f of sueltas) if (!usadas.has(f.id)) resumen.faltan += Number(marcarFalta.run(f.id).changes);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return resumen;
}

// ---------- Stems ----------
// Carpeta de stems de una canción: se nombra por nombre|tamaño (igual que las marcas), así sobrevive
// a mover la carpeta de música o reconstruir la biblioteca
function claveStems(nombre, tamano) {
  return crypto.createHash('sha1').update(`${nombre}|${tamano}`).digest('hex').slice(0, 16);
}
const ARCHIVO_STEMS = 'stems.opus'; // 8 canales: ver preparador/separar.py

// Urgente: stems_orden negativo → va antes que toda la cola normal (entre urgentes, en orden de llegada)
// y se prepara aunque haya música. Una canción que ya estaba en la cola normal sube al frente.
const BASE_URGENTE = -1e13;
function encolarStems(ids, urgente = false) {
  const poner = db.prepare(`UPDATE canciones SET stems = 'cola', stems_info = NULL, stems_orden = ?
                            WHERE id = ? AND falta = 0
                              AND (stems IS NULL OR stems IN ('error', 'no') OR (? AND stems = 'cola' AND stems_orden >= 0))`);
  let n = 0;
  db.exec('BEGIN');
  try {
    const base = urgente ? Date.now() + BASE_URGENTE : Date.now();
    ids.forEach((id, i) => { n += Number(poner.run(base + i, Number(id), urgente ? 1 : 0).changes); });
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  return n;
}

// Automático (decidido por Diego): toda canción sin stems entra sola a la cola, las agregadas más recientemente
// primero, detrás de las que se pidieron a mano. No entran las que dieron error ni las marcadas 'no'
// (se canceló o se liberó su espacio a mano: solo se vuelven a preparar si se piden).
const BASE_AUTOMATICA = 1e13; // stems_orden = BASE - agregada: mayor que cualquier pedido a mano (Date.now())
function encolarAutomaticas() {
  return Number(db.prepare(`UPDATE canciones SET stems = 'cola', stems_info = NULL, stems_orden = ? - agregada
                            WHERE falta = 0 AND stems IS NULL`).run(BASE_AUTOMATICA).changes);
}

function siguienteEnCola() {
  const c = db.prepare(`SELECT id, ruta, nombre, tamano, titulo, stems_orden FROM canciones
                        WHERE stems = 'cola' AND falta = 0 ORDER BY stems_orden LIMIT 1`).get();
  return c ? { ...c, urgente: c.stems_orden < 0 } : null;
}

function contarCola() {
  return db.prepare("SELECT COUNT(*) AS n FROM canciones WHERE stems = 'cola' AND falta = 0").get().n;
}

function marcarStems(id, estado, info = null) {
  db.prepare('UPDATE canciones SET stems = ?, stems_info = ? WHERE id = ?')
    .run(estado, info == null ? null : JSON.stringify(info), Number(id));
}

// Si su carpeta de stems ya no está (se borró por fuera de la app), la canción vuelve a "sin preparar"
// y entra sola a la cola otra vez
function verificarStems(carpetaStems) {
  const listos = db.prepare("SELECT id, nombre, tamano FROM canciones WHERE stems = 'listo'").all();
  const quitar = db.prepare('UPDATE canciones SET stems = NULL, stems_info = NULL WHERE id = ?');
  let n = 0;
  for (const c of listos) {
    const dir = path.join(carpetaStems, claveStems(c.nombre, c.tamano));
    if (!fs.existsSync(path.join(dir, ARCHIVO_STEMS))) { quitar.run(c.id); n++; }
  }
  return n;
}

// ---------- Análisis ----------
function siguienteAnalisis() {
  return db.prepare(`SELECT id, ruta, nombre, tamano, titulo, stems FROM canciones
                     WHERE analisis IS NULL AND falta = 0 ORDER BY id LIMIT 1`).get() || null;
}
function contarAnalisis() {
  return db.prepare('SELECT COUNT(*) AS n FROM canciones WHERE analisis IS NULL AND falta = 0').get().n;
}
function guardarAnalisis(id, r) {
  const num = v => (Number.isFinite(v) ? v : null);
  db.prepare(`UPDATE canciones SET analisis = 'listo', analisis_info = NULL, bpm = ?, primer_beat = ?, tono = ?, camelot = ?,
              inicio_voz = ?, duracion = COALESCE(duracion, ?) WHERE id = ?`)
    .run(num(r.bpm), num(r.primer_beat), r.tono || null, r.camelot || null, num(r.inicio_voz), num(r.duracion), Number(id));
}
function marcarAnalisis(id, estado, info = null) {
  db.prepare('UPDATE canciones SET analisis = ?, analisis_info = ? WHERE id = ?')
    .run(estado, info == null ? null : JSON.stringify(info), Number(id));
}

// Tras borrar una carpeta de stems ("Liberar espacio"): sus canciones quedan "sin preparar" y no se vuelven a
// preparar solas ('no'), si no liberar espacio no serviría de nada
function quitarStemsPorClave(clave) {
  const quitar = db.prepare("UPDATE canciones SET stems = 'no', stems_info = NULL WHERE id = ? AND stems IN ('listo', 'error')");
  for (const c of db.prepare('SELECT id, nombre, tamano FROM canciones WHERE stems IS NOT NULL').all()) {
    if (claveStems(c.nombre, c.tamano) === clave) quitar.run(c.id);
  }
}

function cancionStems(id) {
  return db.prepare('SELECT id, nombre, tamano, stems FROM canciones WHERE id = ?').get(Number(id)) || null;
}

// ---------- Obras (teatro) ----------
const AL_FIN = new Set(['parar', 'siguiente', 'repetir']);

function obras() {
  return db.prepare(`SELECT o.id, o.nombre, COUNT(e.id) AS escenas FROM obras o LEFT JOIN escenas e ON e.obra_id = o.id
                     GROUP BY o.id ORDER BY o.nombre COLLATE NOCASE`).all();
}

// Nombre limpio y no vacío (máx. 80 caracteres)
const nombreObra = n => String(n ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Obra sin nombre';

function crearObra(nombre, cancionIds = []) {
  db.exec('BEGIN');
  try {
    const id = Number(db.prepare('INSERT INTO obras (nombre, creada) VALUES (?, ?)').run(nombreObra(nombre), Date.now()).lastInsertRowid);
    agregarEscenasSinTx(id, cancionIds);
    db.exec('COMMIT');
    return id;
  } catch (err) { db.exec('ROLLBACK'); throw err; }
}

function renombrarObra(id, nombre) {
  db.prepare('UPDATE obras SET nombre = ? WHERE id = ?').run(nombreObra(nombre), Number(id));
  return nombreObra(nombre);
}

function borrarObra(id) {
  return Number(db.prepare('DELETE FROM obras WHERE id = ?').run(Number(id)).changes) > 0;
}

function escenas(obraId) {
  return db.prepare(`SELECT id, cancion_id, inicio, fin, entrada, al_fin, volumen, nota FROM escenas
                     WHERE obra_id = ? ORDER BY orden, id`).all(Number(obraId));
}

// Al final de la lista; solo canciones que existen en la biblioteca
function agregarEscenasSinTx(obraId, cancionIds) {
  const existe = db.prepare('SELECT 1 FROM canciones WHERE id = ?');
  let orden = db.prepare('SELECT COALESCE(MAX(orden), -1) AS m FROM escenas WHERE obra_id = ?').get(obraId).m;
  const poner = db.prepare('INSERT INTO escenas (obra_id, orden, cancion_id) VALUES (?, ?, ?)');
  let n = 0;
  for (const cid of cancionIds.map(Number).filter(Number.isFinite)) {
    if (!existe.get(cid)) continue;
    poner.run(obraId, ++orden, cid);
    n++;
  }
  return n;
}
function agregarEscenas(obraId, cancionIds = []) {
  obraId = Number(obraId);
  if (!db.prepare('SELECT 1 FROM obras WHERE id = ?').get(obraId)) return 0;
  db.exec('BEGIN');
  try { const n = agregarEscenasSinTx(obraId, cancionIds); db.exec('COMMIT'); return n; }
  catch (err) { db.exec('ROLLBACK'); throw err; }
}

// Solo los campos conocidos, con valores dentro de rango; devuelve la escena como quedó
function editarEscena(id, campos = {}) {
  const tiempo = v => (v === null || v === '' || v === undefined ? null : Math.max(0, Math.min(24 * 3600, Number(v))));
  const limpio = {};
  if ('inicio' in campos) limpio.inicio = tiempo(campos.inicio);
  if ('fin' in campos) limpio.fin = tiempo(campos.fin);
  if ('entrada' in campos) limpio.entrada = Math.max(0, Math.min(60, Number(campos.entrada) || 0));
  if ('al_fin' in campos && AL_FIN.has(campos.al_fin)) limpio.al_fin = campos.al_fin;
  if ('volumen' in campos) limpio.volumen = Math.max(0, Math.min(1, Number(campos.volumen)));
  if ('nota' in campos) limpio.nota = String(campos.nota ?? '').slice(0, 300);
  for (const [k, v] of Object.entries(limpio)) if (typeof v === 'number' && !Number.isFinite(v)) delete limpio[k];
  const claves = Object.keys(limpio);
  if (claves.length) {
    db.prepare(`UPDATE escenas SET ${claves.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...claves.map(k => limpio[k]), Number(id));
  }
  return db.prepare('SELECT id, cancion_id, inicio, fin, entrada, al_fin, volumen, nota FROM escenas WHERE id = ?').get(Number(id)) || null;
}

// ids = todas las escenas de la obra en el nuevo orden
function ordenarEscenas(obraId, ids = []) {
  const poner = db.prepare('UPDATE escenas SET orden = ? WHERE id = ? AND obra_id = ?');
  db.exec('BEGIN');
  try { ids.forEach((id, i) => poner.run(i, Number(id), Number(obraId))); db.exec('COMMIT'); }
  catch (err) { db.exec('ROLLBACK'); throw err; }
  return true;
}

function quitarEscena(id) {
  return Number(db.prepare('DELETE FROM escenas WHERE id = ?').run(Number(id)).changes) > 0;
}

// ---------- Marcas y hot cues ----------
const segundos = v => (v === null || v === undefined ? null : Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.min(Number(v), 24 * 3600) : NaN);

function guardarMarca(id, t) {
  const v = segundos(t);
  if (Number.isNaN(v)) return false;
  return Number(db.prepare('UPDATE canciones SET marca = ? WHERE id = ?').run(v, Number(id)).changes) > 0;
}

// Marcas que estaban en localStorage: [{ nombre, tamano, marca }]. Solo se ponen donde no hay marca en la base.
// → claves 'nombre|tamano' que ya quedaron en la base (importadas o que ya tenían), para borrarlas de localStorage
function importarMarcas(lista = []) {
  const poner = db.prepare('UPDATE canciones SET marca = ? WHERE nombre = ? AND tamano = ? AND marca IS NULL');
  const existe = db.prepare('SELECT 1 FROM canciones WHERE nombre = ? AND tamano = ? LIMIT 1');
  const listas = [];
  db.exec('BEGIN');
  try {
    for (const m of Array.isArray(lista) ? lista : []) {
      const v = segundos(m?.marca), nombre = String(m?.nombre ?? ''), tamano = Number(m?.tamano);
      if (v == null || Number.isNaN(v) || !nombre || !Number.isFinite(tamano)) continue;
      poner.run(v, nombre, tamano);
      if (existe.get(nombre, tamano)) listas.push(`${nombre}|${tamano}`);
    }
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  return listas;
}

function cues(cancionId) {
  return db.prepare('SELECT n, tiempo FROM cues WHERE cancion_id = ? ORDER BY n').all(Number(cancionId));
}
// t = null borra el cue
function guardarCue(cancionId, n, t) {
  n = Number(n);
  const v = segundos(t);
  if (!Number.isInteger(n) || n < 1 || n > 8 || Number.isNaN(v)) return false;
  if (v == null) db.prepare('DELETE FROM cues WHERE cancion_id = ? AND n = ?').run(Number(cancionId), n);
  else db.prepare(`INSERT INTO cues (cancion_id, n, tiempo) VALUES (?, ?, ?)
                   ON CONFLICT(cancion_id, n) DO UPDATE SET tiempo = excluded.tiempo`).run(Number(cancionId), n, v);
  return true;
}

function cerrar() {
  try { db?.close(); } catch {}
  db = null;
}

module.exports = {
  abrir, carpetas, agregarCarpeta, canciones, rutaDe, guardarInfo, editarNombre, escanear, cerrar,
  guardarMarca, importarMarcas, cues, guardarCue,
  claveStems, ARCHIVO_STEMS, encolarStems, encolarAutomaticas, quitarStemsPorClave,
  obras, crearObra, renombrarObra, borrarObra, escenas, agregarEscenas, editarEscena, ordenarEscenas, quitarEscena,
  siguienteAnalisis, contarAnalisis, guardarAnalisis, marcarAnalisis, siguienteEnCola, contarCola, marcarStems, verificarStems, cancionStems,
};
