'use strict';
// Puente seguro entre la interfaz y el proceso principal.
// El acceso a disco (biblioteca, archivos) llegará por IPC en los siguientes pasos.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mezcladora', {
  plataforma: process.platform,
  versiones: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
  },
  biblioteca: {
    canciones: () => ipcRenderer.invoke('biblioteca:canciones'),
    carpetas: () => ipcRenderer.invoke('biblioteca:carpetas'),
    // Revisa las carpetas → { nuevas, movidas, faltan, volvieron, copiando, carpetasNoEncontradas } o null si falló
    escanear: () => ipcRenderer.invoke('biblioteca:escanear'),
    // Abre el selector de carpetas → { id, sub, yaEstaba, unidas } o null si se canceló o falló
    agregarCarpeta: () => ipcRenderer.invoke('biblioteca:agregarCarpeta'),
    // Marca de inicio (s, o null = sin marca) → true si se guardó
    guardarMarca: (id, t) => ipcRenderer.invoke('biblioteca:guardarMarca', id, t),
    // Una sola vez: marcas de localStorage [{ nombre, tamano, marca }] → claves 'nombre|tamano' ya en la base, o null
    importarMarcas: lista => ipcRenderer.invoke('biblioteca:importarMarcas', lista),
    // Hot cues de una canción → [{ n, tiempo }]; guardarCue(id, n, null) lo borra
    cues: id => ipcRenderer.invoke('biblioteca:cues', id),
    guardarCue: (id, n, t) => ipcRenderer.invoke('biblioteca:guardarCue', id, n, t),
    // Algo cambió en las carpetas (lo detecta el vigilante) → mismo resumen que escanear
    alCambiar: cb => {
      const f = (_e, r) => cb(r);
      ipcRenderer.on('biblioteca:cambio', f);
      return () => ipcRenderer.removeListener('biblioteca:cambio', f);
    },
    // Guarda duración y resolución que se conocen al cargar la canción en un deck
    guardarInfo: (id, info) => ipcRenderer.invoke('biblioteca:guardarInfo', id, info),
    // Corrige título/artista a mano; datos vacíos = volver a lo automático → { titulo, artista, nombre_manual }
    editarNombre: (id, datos) => ipcRenderer.invoke('biblioteca:editarNombre', id, datos),
  },
  // Teatro: cada función devuelve null / false / 0 si falló
  obras: {
    lista: () => ipcRenderer.invoke('obras:lista'),                       // [{ id, nombre, escenas }]
    crear: (nombre, cancionIds) => ipcRenderer.invoke('obras:crear', nombre, cancionIds), // → id
    renombrar: (id, nombre) => ipcRenderer.invoke('obras:renombrar', id, nombre),          // → nombre guardado
    borrar: id => ipcRenderer.invoke('obras:borrar', id),
    // [{ id, cancion_id, inicio, fin, entrada, al_fin, volumen, nota }] en orden
    escenas: id => ipcRenderer.invoke('obras:escenas', id),
    agregar: (id, cancionIds) => ipcRenderer.invoke('obras:agregar', id, cancionIds),       // → cuántas
    editarEscena: (id, campos) => ipcRenderer.invoke('obras:editarEscena', id, campos),     // → escena como quedó
    ordenar: (id, escenaIds) => ipcRenderer.invoke('obras:ordenar', id, escenaIds),
    quitarEscena: id => ipcRenderer.invoke('obras:quitarEscena', id),
  },
  preparador: {
    // { disponible, activo, cargando, pausado, musica, actual: { id, titulo, pct, etapa, urgente }, enCola }
    estado: () => ipcRenderer.invoke('preparador:estado'),
    // urgente = se prepara primero y aunque haya música sonando
    encolar: (ids, urgente = false) => ipcRenderer.invoke('preparador:encolar', ids, !!urgente),
    cancelar: id => ipcRenderer.invoke('preparador:cancelar', id),
    // Avisar si hay música sonando (el preparador se pausa)
    musica: sonando => ipcRenderer.send('preparador:musica', !!sonando),
    alCambiarEstado: cb => {
      const f = (_e, e) => cb(e);
      ipcRenderer.on('preparador:estado', f);
      return () => ipcRenderer.removeListener('preparador:estado', f);
    },
    // { id, analisis, bpm, primer_beat, tono, camelot, inicio_voz } al terminar de analizar una canción
    alCambiarAnalisis: cb => {
      const f = (_e, a) => cb(a);
      ipcRenderer.on('preparador:analisis', f);
      return () => ipcRenderer.removeListener('preparador:analisis', f);
    },
    // { id, stems, stems_info } cuando cambia el estado de una canción
    alCambiarCancion: cb => {
      const f = (_e, c) => cb(c);
      ipcRenderer.on('preparador:cancion', f);
      return () => ipcRenderer.removeListener('preparador:cancion', f);
    },
  },
  espacio: {
    // { carpeta, totalMb, libreGb, items: [{ clave, mb, id, titulo, artista, estado: ok|falta|suelta|preparando }] }
    resumen: () => ipcRenderer.invoke('espacio:resumen'),
    // Borra stems; enUso = claves que no se deben tocar → { liberadoMb, fallidas }
    borrar: (claves, enUso) => ipcRenderer.invoke('espacio:borrar', claves, enUso),
    // Elige otra carpeta y mueve los stems → { carpeta, movidas, libreGb } | { error } | null
    cambiarCarpeta: () => ipcRenderer.invoke('espacio:cambiarCarpeta'),
  },
  video: {
    // { conectada, nombre, ancho, alto } de la pantalla externa
    estado: () => ipcRenderer.invoke('video:estado'),
    // Vuelve a buscar la pantalla externa y coloca ahí la ventana de video
    recolocar: () => ipcRenderer.invoke('video:recolocar'),
    alCambiar: cb => {
      const f = (_e, estado) => cb(estado);
      ipcRenderer.on('video:estado', f);
      return () => ipcRenderer.removeListener('video:estado', f);
    },
  },
});
