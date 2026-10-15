'use strict';
// Teatro: obras (listas de escena, como QLab). Paso 1: armar y editar la lista.
// Cada escena = una canción con su propio inicio, fin, fundido de entrada, qué hacer al llegar al fin,
// volumen y nota. Usa funciones de mezcladora.js ($, lib, store, toast, esc, tituloDe, decks, loadTrack...).

const Teatro = (() => {
  const api = window.mezcladora.obras;
  const AL_FIN = { parar: 'Parar', siguiente: 'Siguiente sola', repetir: 'Repetir' };
  const ARRASTRE_ESCENA = 'application/x-mezcladora-escena';

  let obras = [];      // [{ id, nombre, escenas }]
  let obra = null;     // obra abierta: { id, nombre, escenas: [...] }
  let sel = 0;         // escena elegida (↑ ↓ / clic)
  let modo = store.get('cfg:modo', 'dj');

  const abierta = () => lib.cat.startsWith('obra:') && !lib.q.trim();
  const cancion = e => lib.canciones.find(c => c.id === e.cancion_id);

  // ---------- Tiempos: "1:42.5" ↔ 102.5 ----------
  function fmtT(s) {
    if (s == null || !isFinite(s)) return '';
    const m = Math.floor(s / 60), r = s - m * 60;
    const seg = Number.isInteger(Math.round(r * 10) / 10) ? String(Math.round(r)).padStart(2, '0') : r.toFixed(1).padStart(4, '0');
    return `${m}:${seg}`;
  }
  // Acepta "102", "1:42", "1:42.5", "1:02:03"; vacío = null; inválido = NaN
  function leerT(txt) {
    const t = String(txt).trim().replace(',', '.');
    if (!t) return null;
    if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(t)) return NaN;
    return t.split(':').reduce((acc, p) => acc * 60 + Number(p), 0);
  }
  // Marca de inicio guardada de la canción (la de los decks), o 0
  const marcaDe = c => (c ? Number(store.get(`mark:${c.nombre}|${c.tamano}`, null)) || 0 : 0);
  const inicioReal = (e, c) => e.inicio ?? marcaDe(c);
  const finReal = (e, c) => e.fin ?? (c?.duracion || null);
  function duracion(e, c) {
    const f = finReal(e, c);
    return f == null ? null : Math.max(0, f - inicioReal(e, c));
  }

  // ---------- Datos ----------
  async function cargarObras() {
    obras = (await api.lista()) || [];
    // La obra que estaba abierta al cerrar la app
    if (lib.cat.startsWith('obra:')) {
      const id = Number(lib.cat.slice(5));
      if (obras.some(o => o.id === id)) await abrir(id, false);
      else { lib.cat = 'todo'; store.set('cfg:libCat', lib.cat); }
    }
    filtrarBiblioteca();
  }

  async function abrir(id, guardar = true) {
    const es = await api.escenas(id);
    if (!es) return toast('No se pudo abrir la obra');
    const o = obras.find(x => x.id === id);
    obra = { id, nombre: o?.nombre || 'Obra', escenas: es };
    sel = 0;
    lib.cat = `obra:${id}`;
    if (guardar) { store.set('cfg:libCat', lib.cat); store.set('cfg:obra', id); }
  }

  function contar() {
    const o = obra && obras.find(x => x.id === obra.id);
    if (o) o.escenas = obra.escenas.length;
  }

  // ---------- Panel izquierdo ----------
  function renderNav() {
    $('#libObras').innerHTML = obras.map(o => `<button class="navItem obra${lib.cat === `obra:${o.id}` ? ' on' : ''}" data-cat="obra:${o.id}"
        title="${esc(o.nombre)} · arrastra canciones aquí para agregarlas"><span class="nm">${esc(o.nombre)}</span><span class="n">${o.escenas || ''}</span></button>`).join('')
      || '<div class="muted small">Abre una carpeta y usa "Crear obra"</div>';
  }

  // ---------- Tabla de escenas ----------
  function render() {
    const enObra = abierta() && obra;
    $('#libTabla').hidden = !!enObra;
    $('#obraTabla').hidden = !enObra;
    $('#obraHead').hidden = !enObra;
    if (!enObra) return false;
    if (document.activeElement !== $('#obraNombre')) $('#obraNombre').value = obra.nombre;
    const es = obra.escenas;
    sel = Math.max(0, Math.min(es.length - 1, sel));
    let total = 0, incompleto = false;
    $('#obraRows').innerHTML = es.length ? es.map((e, i) => {
      const c = cancion(e);
      const dur = duracion(e, c);
      if (dur == null) incompleto = true; else total += dur;
      return filaHTML(e, i, c, dur);
    }).join('') : '<tr><td colspan="11" class="libEmpty">Obra vacía: arrastra canciones de la biblioteca sobre su nombre, en el panel de la izquierda.</td></tr>';
    $('#libCount').textContent = es.length ? `${es.length} escenas · ${incompleto ? '≥ ' : ''}${fmt(total)}` : '';
    return true;
  }

  function filaHTML(e, i, c, dur) {
    const falta = !c || c.falta;
    const ini = inicioReal(e, c), fin = finReal(e, c);
    const mal = fin != null && fin <= ini;
    return `<tr data-i="${i}" data-id="${e.id}" class="${i === sel ? 'sel' : ''}${falta ? ' falta' : ''}">
      <td class="asa" draggable="true" title="Arrastra para cambiar el orden (o a un deck para escucharla)">⠿</td>
      <td class="num">${i + 1}</td>
      <td class="tTit" title="${esc(c?.nombre || '')}">${c ? esc(tituloDe(c)) : '(canción borrada)'}${falta ? ' <span class="tag">NO ENCONTRADO</span>' : ''}</td>
      <td><input type="text" class="eT" data-campo="inicio" value="${fmtT(e.inicio)}" placeholder="${fmtT(marcaDe(c)) || '0:00'}"
        title="Inicio (vacío = la marca de inicio de la canción). Ej. 1:42 o 1:42.5"></td>
      <td><input type="text" class="eT${mal ? ' mal' : ''}" data-campo="fin" value="${fmtT(e.fin)}" placeholder="${c?.duracion ? fmtT(c.duracion) : 'final'}"
        title="Fin (vacío = hasta que termine la canción)"></td>
      <td class="num dur${mal ? ' mal' : ''}">${dur == null ? '?' : fmt(dur)}</td>
      <td><input type="text" class="eN" data-campo="entrada" value="${e.entrada}" title="Fundido de entrada en segundos (0 = de golpe)"><span class="u">s</span></td>
      <td><select data-campo="al_fin" title="Qué pasa al llegar al fin">${Object.entries(AL_FIN)
        .map(([v, t]) => `<option value="${v}"${e.al_fin === v ? ' selected' : ''}>${t}</option>`).join('')}</select></td>
      <td><input type="text" class="eN" data-campo="volumen" value="${Math.round(e.volumen * 100)}" title="Volumen de la escena (0-100 %)"><span class="u">%</span></td>
      <td class="tNota"><input type="text" class="eNota" data-campo="nota" value="${esc(e.nota)}" placeholder="Nota" maxlength="300"></td>
      <td class="libLoad"><button data-deck="A" title="Cargar en el deck A">A</button><button data-deck="B" title="Cargar en el deck B">B</button><button data-quitar title="Quitar de la obra">×</button></td>
    </tr>`;
  }

  // Guarda un campo editado; si no es válido, avisa y regresa al valor anterior
  async function guardarCampo(input) {
    const tr = input.closest('tr[data-id]');
    const e = obra?.escenas.find(x => x.id === Number(tr?.dataset.id));
    if (!e) return;
    const campo = input.dataset.campo, c = cancion(e);
    let v = input.value;
    if (campo === 'inicio' || campo === 'fin') {
      v = leerT(v);
      if (Number.isNaN(v)) { toast('Tiempo no válido: usa minutos:segundos, por ejemplo 1:42'); return refrescarFila(tr, e); }
      const ini = campo === 'inicio' ? (v ?? marcaDe(c)) : inicioReal(e, c);
      const fin = campo === 'fin' ? (v ?? c?.duracion ?? null) : finReal(e, c);
      if (fin != null && fin <= ini) { toast('El fin tiene que ir después del inicio'); return refrescarFila(tr, e); }
      if (c?.duracion && v != null && v > c.duracion) { toast(`La canción dura ${fmtT(c.duracion)}`); return refrescarFila(tr, e); }
    } else if (campo === 'entrada') {
      v = Number(String(v).replace(',', '.'));
      if (!isFinite(v) || v < 0 || v > 60) { toast('Entrada: de 0 a 60 segundos'); return refrescarFila(tr, e); }
    } else if (campo === 'volumen') {
      v = Number(v);
      if (!isFinite(v) || v < 0 || v > 100) { toast('Volumen: de 0 a 100 %'); return refrescarFila(tr, e); }
      v /= 100;
    }
    const nueva = await api.editarEscena(e.id, { [campo]: v });
    if (!nueva) { toast('No se pudo guardar el cambio'); return refrescarFila(tr, e); }
    Object.assign(e, nueva);
    refrescarFila(tr, e);
  }

  // Redibuja solo esa fila (sin tocar la que está editando el usuario) y el total
  function refrescarFila(tr, e) {
    const i = obra.escenas.indexOf(e);
    if (i < 0 || !tr.isConnected) return;
    const nuevo = document.createElement('tbody');
    nuevo.innerHTML = filaHTML(e, i, cancion(e), duracion(e, cancion(e)));
    const fila = nuevo.firstElementChild;
    // Conserva lo que el usuario está escribiendo en otra celda de la misma fila
    const activo = document.activeElement;
    if (activo && tr.contains(activo) && activo.dataset.campo) {
      const mismo = fila.querySelector(`[data-campo="${activo.dataset.campo}"]`);
      tr.replaceWith(fila);
      if (mismo) { mismo.value = activo.value; mismo.focus(); }
    } else tr.replaceWith(fila);
    const es = obra.escenas;
    let total = 0, incompleto = false;
    for (const x of es) { const d = duracion(x, cancion(x)); if (d == null) incompleto = true; else total += d; }
    $('#libCount').textContent = `${es.length} escenas · ${incompleto ? '≥ ' : ''}${fmt(total)}`;
  }

  // ---------- Acciones ----------
  async function crearDesdeCarpeta() {
    if (!lib.cat.startsWith('dir:')) return;
    const canciones = lib.vista.filter(c => !c.falta);
    if (!canciones.length) return toast('Esta carpeta no tiene canciones sueltas');
    const base = $('#libFolders .navItem.on .nm')?.textContent || 'Obra';
    let nombre = base, n = 2;
    while (obras.some(o => o.nombre.toLowerCase() === nombre.toLowerCase())) nombre = `${base} (${n++})`;
    const id = await api.crear(nombre, canciones.map(c => c.id));
    if (!id) return toast('No se pudo crear la obra');
    obras = (await api.lista()) || obras;
    await abrir(id);
    filtrarBiblioteca();
    toast(`Obra "${nombre}" creada con ${canciones.length} escenas`);
  }

  async function agregar(obraId, cancionIds) {
    const n = await api.agregar(obraId, cancionIds);
    if (!n) return toast('No se pudo agregar a la obra');
    obras = (await api.lista()) || obras;
    const o = obras.find(x => x.id === obraId);
    if (obra?.id === obraId) { obra.escenas = (await api.escenas(obraId)) || obra.escenas; sel = obra.escenas.length - 1; }
    filtrarBiblioteca();
    toast(`Agregada a "${o?.nombre || 'la obra'}" (escena ${o?.escenas ?? ''})`);
  }

  async function quitar(e) {
    const c = cancion(e);
    if (!confirm(`¿Quitar "${c ? tituloDe(c) : 'esta escena'}" de la obra? (la canción sigue en la biblioteca)`)) return;
    if (!await api.quitarEscena(e.id)) return toast('No se pudo quitar');
    obra.escenas = obra.escenas.filter(x => x !== e);
    contar();
    filtrarBiblioteca();
  }

  async function mover(desde, hasta) {
    const es = [...obra.escenas];
    const [e] = es.splice(desde, 1);
    es.splice(hasta, 0, e);
    if (!await api.ordenar(obra.id, es.map(x => x.id))) return toast('No se pudo cambiar el orden');
    obra.escenas = es;
    sel = hasta;
    filtrarBiblioteca();
  }

  async function renombrar(nombre) {
    if (!obra) return;
    const guardado = await api.renombrar(obra.id, nombre);
    if (!guardado) return toast('No se pudo renombrar');
    obra.nombre = guardado;
    const o = obras.find(x => x.id === obra.id);
    if (o) o.nombre = guardado;
    $('#obraNombre').value = guardado;
    renderNav();
  }

  async function borrar() {
    if (!obra || !confirm(`¿Borrar la obra "${obra.nombre}" con sus ${obra.escenas.length} escenas? Las canciones siguen en la biblioteca.`)) return;
    if (!await api.borrar(obra.id)) return toast('No se pudo borrar la obra');
    toast(`Obra "${obra.nombre}" borrada`);
    obras = obras.filter(o => o.id !== obra.id);
    obra = null;
    lib.cat = 'todo';
    store.set('cfg:libCat', lib.cat);
    filtrarBiblioteca();
  }

  // ↑ ↓ y Enter / Shift+Enter con una obra abierta
  function moverSel(delta) {
    const n = obra?.escenas.length || 0;
    if (!n) return;
    $(`#obraRows tr[data-i="${sel}"]`)?.classList.remove('sel');
    sel = Math.max(0, Math.min(n - 1, sel + delta));
    const fila = $(`#obraRows tr[data-i="${sel}"]`);
    if (!fila) return;
    fila.classList.add('sel');
    const wrap = $('.libWrap'), cab = $('#obraTabla thead').offsetHeight;
    if (fila.offsetTop - cab < wrap.scrollTop) wrap.scrollTop = fila.offsetTop - cab;
    else if (fila.offsetTop + fila.offsetHeight > wrap.scrollTop + wrap.clientHeight) wrap.scrollTop = fila.offsetTop + fila.offsetHeight - wrap.clientHeight;
  }
  function cargar(deckId, i = sel) {
    const e = obra?.escenas[i], c = e && cancion(e);
    if (!c) return toast('No hay escena elegida');
    if (loadTrack(decks[deckId], c)) toast(`Deck ${deckId}: ${tituloDe(c)}`);
  }

  // ---------- Modo (DJ / Teatro) ----------
  function ponerModo(m, avisar = true) {
    modo = m === 'teatro' ? 'teatro' : 'dj';
    store.set('cfg:modo', modo);
    document.querySelectorAll('.modos [data-modo]').forEach(b => b.classList.toggle('on', b.dataset.modo === modo));
    document.body.classList.toggle('modoTeatro', modo === 'teatro');
    if (modo === 'teatro' && !lib.cat.startsWith('obra:')) {
      const ultima = store.get('cfg:obra', null);
      const o = obras.find(x => x.id === ultima) || obras[0];
      if (o) abrir(o.id).then(filtrarBiblioteca);
    }
    if (avisar) toast(modo === 'teatro' ? 'Modo Teatro: lanzar escenas llega en el siguiente paso' : 'Modo DJ');
  }

  // ---------- Eventos ----------
  function iniciar() {
    $('.modos').addEventListener('click', e => {
      const b = e.target.closest('[data-modo]');
      if (b) ponerModo(b.dataset.modo);
    });
    ponerModo(modo, false);

    $('#crearObra').addEventListener('click', crearDesdeCarpeta);
    $('#obraBorrar').addEventListener('click', borrar);
    const nom = $('#obraNombre');
    nom.addEventListener('change', () => renombrar(nom.value));
    nom.addEventListener('keydown', e => { if (e.code === 'Enter' || e.code === 'NumpadEnter') nom.blur(); });

    const rows = $('#obraRows');
    rows.addEventListener('change', e => { if (e.target.dataset.campo) guardarCampo(e.target); });
    // Enter en una celda = guardar y devolver el teclado a la mezcladora
    rows.addEventListener('keydown', e => { if ((e.code === 'Enter' || e.code === 'NumpadEnter') && e.target.matches('input')) e.target.blur(); });
    rows.addEventListener('click', e => {
      const tr = e.target.closest('tr[data-i]');
      if (!tr || e.target.closest('input, select')) return;
      const i = Number(tr.dataset.i);
      moverSel(i - sel);
      const b = e.target.closest('button');
      if (b?.dataset.deck) { initAudio(); cargar(b.dataset.deck, i); }
      else if (b?.hasAttribute('data-quitar')) quitar(obra.escenas[i]);
    });

    // Arrastrar: desde el asa para reordenar; también se puede soltar en un deck para escucharla
    let desde = null;
    rows.addEventListener('dragstart', e => {
      const tr = e.target.closest?.('tr[data-i]');
      if (!tr || !e.target.classList?.contains('asa')) return e.preventDefault();
      desde = Number(tr.dataset.i);
      const c = cancion(obra.escenas[desde]);
      e.dataTransfer.setData(ARRASTRE_ESCENA, String(desde));
      if (c && !c.falta) e.dataTransfer.setData(ARRASTRE_BIBLIOTECA, String(c.id));
      e.dataTransfer.setDragImage(tr, 10, 10);
      e.dataTransfer.effectAllowed = 'copyMove';
      tr.classList.add('arrastrando');
    });
    const limpiar = () => rows.querySelectorAll('.soltarArriba, .soltarAbajo, .arrastrando').forEach(x => x.classList.remove('soltarArriba', 'soltarAbajo', 'arrastrando'));
    rows.addEventListener('dragend', () => { desde = null; limpiar(); });
    const destino = e => {
      const tr = e.target.closest?.('tr[data-i]');
      if (!tr) return null;
      const r = tr.getBoundingClientRect();
      return { tr, abajo: e.clientY > r.top + r.height / 2 };
    };
    rows.addEventListener('dragover', e => {
      if (desde == null || !e.dataTransfer.types.includes(ARRASTRE_ESCENA)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const d = destino(e);
      rows.querySelectorAll('.soltarArriba, .soltarAbajo').forEach(x => x.classList.remove('soltarArriba', 'soltarAbajo'));
      if (d) d.tr.classList.add(d.abajo ? 'soltarAbajo' : 'soltarArriba');
    });
    rows.addEventListener('drop', e => {
      if (desde == null) return;
      e.preventDefault();
      const d = destino(e);
      const de = desde;
      desde = null; limpiar();
      if (!d) return;
      let a = Number(d.tr.dataset.i) + (d.abajo ? 1 : 0);
      if (a > de) a--;
      if (a !== de) mover(de, a);
    });

    // Soltar canciones de la biblioteca sobre una obra del panel izquierdo
    const nav = $('#libObras');
    nav.addEventListener('dragover', e => {
      const b = e.target.closest('[data-cat^="obra:"]');
      if (!b || !e.dataTransfer.types.includes(ARRASTRE_BIBLIOTECA) || e.dataTransfer.types.includes(ARRASTRE_ESCENA)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      nav.querySelectorAll('.soltar').forEach(x => x !== b && x.classList.remove('soltar'));
      b.classList.add('soltar');
    });
    nav.addEventListener('dragleave', e => e.target.closest?.('.soltar')?.classList.remove('soltar'));
    nav.addEventListener('drop', e => {
      const b = e.target.closest('[data-cat^="obra:"]');
      nav.querySelectorAll('.soltar').forEach(x => x.classList.remove('soltar'));
      const id = Number(e.dataTransfer.getData(ARRASTRE_BIBLIOTECA));
      if (!b || !id || e.dataTransfer.types.includes(ARRASTRE_ESCENA)) return;
      e.preventDefault();
      agregar(Number(b.dataset.cat.slice(5)), [id]);
    });

    cargarObras();
  }

  return {
    iniciar, render, renderNav, abrir, abierta, moverSel, cargar,
    get modo() { return modo; },
  };
})();

Teatro.iniciar();
