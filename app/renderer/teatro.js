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
  const marcaDe = c => (c ? Number(c.marca) || 0 : 0); // marca de inicio de la canción (en la biblioteca)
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
    estadoShow();
    return true;
  }

  // Todo se guarda solo al cambiarlo; este aviso lo confirma
  let guardadoTimer;
  function avisarGuardado() {
    const el = $('#obraGuardado');
    el.classList.add('show');
    clearTimeout(guardadoTimer);
    guardadoTimer = setTimeout(() => el.classList.remove('show'), 1500);
  }

  function filaHTML(e, i, c, dur) {
    const falta = !c || c.falta;
    const ini = inicioReal(e, c), fin = finReal(e, c);
    const mal = fin != null && fin <= ini;
    const suena = show?.obra === obra && show.i === i;
    return `<tr data-i="${i}" data-id="${e.id}" class="${i === sel ? 'sel' : ''}${falta ? ' falta' : ''}${suena ? ' sonando' : ''}">
      <td class="asa" draggable="true" title="Arrastra para cambiar el orden (o a un deck para escucharla)">⠿</td>
      <td class="num">${suena ? '▶' : i + 1}</td>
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
    avisarGuardado();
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
    avisarGuardado();
  }

  async function mover(desde, hasta) {
    const es = [...obra.escenas];
    const [e] = es.splice(desde, 1);
    es.splice(hasta, 0, e);
    if (!await api.ordenar(obra.id, es.map(x => x.id))) return toast('No se pudo cambiar el orden');
    obra.escenas = es;
    sel = hasta;
    filtrarBiblioteca();
    avisarGuardado();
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
    avisarGuardado();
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
    estadoShow();
    if (!fila) return;
    fila.classList.add('sel');
    const wrap = $('.libWrap'), cab = $('#obraTabla thead').offsetHeight;
    if (fila.offsetTop - cab < wrap.scrollTop) wrap.scrollTop = fila.offsetTop - cab;
    else if (fila.offsetTop + fila.offsetHeight > wrap.scrollTop + wrap.clientHeight) wrap.scrollTop = fila.offsetTop + fila.offsetHeight - wrap.clientHeight;
  }
  // Escuchar una escena: se carga ya en su Inicio y el deck queda ligado a ella (para marcar con R / Shift+R)
  async function cargar(deckId, i = sel) {
    const e = obra?.escenas[i], c = e && cancion(e), d = decks[deckId];
    if (!c) return toast('No hay escena elegida');
    if (!loadTrack(d, c)) return;
    const o = obra;
    ligar(d, o, e);
    toast(`Deck ${deckId}: escena ${i + 1}${modo === 'teatro' ? ` · ${Teclas.etiqueta(`${deckId}.mark`)} marca su inicio, ${Teclas.etiqueta(`${deckId}.clearMark`)} su fin` : ''}`);
    const loadId = d.loadId;
    if (await esperarCarga(d, loadId)) d.audio.currentTime = Math.min(inicioReal(e, c), Math.max(0, (d.audio.duration || 1) - 0.5));
  }

  // ---------- Marcar inicio y fin escuchando ----------
  // Un deck queda ligado a la escena que se cargó en él (botones A/B de la escena, o GO). En modo Teatro,
  // la tecla de "Marcar inicio" del deck pone el Inicio de esa escena y con Shift, su Fin.
  function ligar(d, o, e) {
    d.escena = { obra: o, e, loadId: d.loadId };
    renderMark(d);
  }
  function ligada(d) {
    const l = d.escena;
    return l && l.loadId === d.loadId && l.obra.escenas.includes(l.e) ? l : null;
  }
  // Para la barra del deck: { n, inicio, fin } o null
  function marcasDeck(d) {
    if (modo !== 'teatro') return null;
    const l = ligada(d);
    if (!l) return null;
    return { n: l.obra.escenas.indexOf(l.e) + 1, inicio: inicioReal(l.e, cancion(l.e)), fin: l.e.fin };
  }
  // Devuelve true si la tecla se usó para la escena (en modo DJ, false: marca normal de la canción)
  function marcarDeck(d, campo) {
    if (modo !== 'teatro') return false;
    if (!needTrack(d)) return true;
    const l = ligada(d);
    if (!l) {
      toast(`Deck ${d.id}: carga una escena con sus botones A / B para marcar su inicio y fin`);
      return true;
    }
    guardarMarca(d, l, campo);
    return true;
  }
  async function guardarMarca(d, l, campo) {
    const e = l.e, c = cancion(e), n = l.obra.escenas.indexOf(e) + 1;
    const t = Math.round(d.audio.currentTime * 10) / 10;
    const fin = finReal(e, c), ini = inicioReal(e, c);
    if (campo === 'inicio' && fin != null && t >= fin) return toast(`Escena ${n}: el inicio tiene que ir antes del fin (${fmtT(fin)})`);
    if (campo === 'fin' && t <= ini) return toast(`Escena ${n}: el fin tiene que ir después del inicio (${fmtT(ini)})`);
    const nueva = await api.editarEscena(e.id, { [campo]: t });
    if (!nueva) return toast('No se pudo guardar la marca');
    Object.assign(e, nueva);
    renderMark(d);
    if (obra === l.obra) filtrarBiblioteca();
    avisarGuardado();
    toast(`Escena ${n}: ${campo === 'inicio' ? 'Inicio' : 'Fin'} en ${fmtT(t)}`);
  }

  // ---------- Show: GO, fin de escena y encadenado ----------
  // GO carga la escena elegida en el deck que no suena, salta a su inicio, pone su volumen y hace la
  // transición con su fundido de entrada. Un vigilante (temporizador, sigue aunque la ventana esté
  // minimizada) revisa el fin: Siguiente sola = la siguiente entra de modo que su fundido termine en el fin;
  // Parar = baja en 2 s terminando en el fin; Repetir = vuelve al inicio.
  const SALIDA = 2;          // s del fundido al parar
  let show = null;           // { obra, i, e, deck, loadId, disparado }
  let lanzando = 0;          // evita dos GO encimados mientras carga una escena
  let vigilante = null;

  function esperarCarga(d, loadId) {
    return new Promise(res => {
      if (d.audio.readyState >= 3) return res(true);
      const fin = ok => { clearTimeout(t); d.audio.removeEventListener('canplay', listo); res(ok && loadId === d.loadId); };
      const listo = () => fin(true);
      const t = setTimeout(() => fin(false), 10000);
      d.audio.addEventListener('canplay', listo);
    });
  }

  async function lanzar(o, i) {
    const e = o.escenas[i], c = e && cancion(e);
    if (!e) return toast('No hay más escenas');
    if (!c || c.falta) { toast(`Escena ${i + 1}: el archivo no se encuentra`); return detener(false); }
    initAudio();
    const turno = ++lanzando;
    cancelTransition();
    // El deck contrario al de la escena que suena (o al que está al aire, si no hay show)
    const d = show ? (show.deck === decks.A ? decks.B : decks.A) : (state.xf < 0.5 ? decks.B : decks.A);
    if (!loadTrack(d, c, { forzar: true })) return;
    ligar(d, o, e);
    const loadId = d.loadId;
    if (!await esperarCarga(d, loadId) || turno !== lanzando) {
      if (turno === lanzando) toast(`Escena ${i + 1}: no se pudo cargar a tiempo`);
      return;
    }
    d.audio.currentTime = Math.min(inicioReal(e, c), Math.max(0, (d.audio.duration || 1) - 0.5));
    setVol(d, e.volumen);
    $(`.fcol[data-deck="${d.id}"] .vol`).value = Math.round(e.volumen * 100);
    autoTransition(e.entrada <= 0, Math.max(0.05, e.entrada), true, d);
    show = { obra: o, i, e, deck: d, loadId, disparado: false };
    if (obra === o) sel = Math.min(i + 1, o.escenas.length - 1);
    if (!vigilante) vigilante = setInterval(vigilar, 50);
    filtrarBiblioteca();
  }

  function go() {
    if (!obra) return toast('Abre una obra para lanzar sus escenas');
    if (!obra.escenas.length) return toast('La obra no tiene escenas');
    // Si ya sonó la última y el cursor sigue ahí, no la repite por accidente
    if (show?.obra === obra && show.i === sel && sel === obra.escenas.length - 1 && !show.deck.audio.paused) {
      return toast('Ya es la última escena');
    }
    lanzar(obra, sel);
  }

  // Baja la escena actual en `secs` y la pausa; corta la cadena
  function bajarYParar(d, secs) {
    const g = d.volGain?.gain;
    if (!g || d.audio.paused) return;
    const t = ctx.currentTime;
    holdParam(g); g.linearRampToValueAtTime(0, t + secs);
    const loadId = d.loadId;
    setTimeout(() => {
      if (d.loadId === loadId) d.audio.pause();
      holdParam(g); g.setValueAtTime(d.vol, ctx.currentTime + 0.02); // listo para la próxima
    }, secs * 1000 + 60);
  }

  function parar() {
    if (!show) return toast('No hay ninguna escena sonando');
    const d = show.deck;
    detener(false);
    bajarYParar(d, SALIDA);
    toast('Escena detenida');
  }

  // Corta la cadena (Pánico, Parar, o cuando el usuario cambia el deck de la escena)
  function detener(redibujar = true) {
    show = null;
    lanzando++;
    clearInterval(vigilante); vigilante = null;
    if (redibujar) filtrarBiblioteca(); else estadoShow();
  }

  function vigilar() {
    if (!show) return;
    const { deck: d, e, obra: o, i } = show;
    if (d.loadId !== show.loadId) return detener(); // alguien cargó otra canción en ese deck
    const c = cancion(e), a = d.audio;
    if (a.paused && !a.ended) return estadoShow();   // en pausa a mano: se espera
    const r = ritmo(d);
    const fin = Math.min(finReal(e, c) ?? a.duration, a.duration || Infinity);
    const ini = inicioReal(e, c);
    const falta = (fin - a.currentTime) / r;           // segundos reales hasta el fin
    estadoShow(falta);
    if (show.disparado || !isFinite(falta)) return;
    if (e.al_fin === 'repetir') {
      if (falta <= 0.03 || a.ended) { a.currentTime = ini; if (a.paused) a.play().catch(() => {}); }
      return;
    }
    const sig = o.escenas[i + 1];
    if (e.al_fin === 'siguiente' && sig) {
      // La siguiente entra a tiempo para que su fundido termine en el fin de esta
      const anticipo = Math.min(sig.entrada, Math.max(0, fin - ini) / r);
      if (falta <= anticipo || a.ended) { show.disparado = true; lanzar(o, i + 1); }
      return;
    }
    // Parar (o "Siguiente sola" en la última escena)
    if (falta <= SALIDA || a.ended) {
      show.disparado = true;
      bajarYParar(d, Math.max(0.05, Math.min(SALIDA, falta)));
      setTimeout(() => { if (show?.deck === d && show.disparado) detener(); }, SALIDA * 1000 + 200);
    }
  }

  // Barra de estado del show (arriba de la tabla) y marca de la escena que suena
  function estadoShow(falta) {
    const el = $('#obraEstado');
    if (!el) return;
    if (!show) {
      el.textContent = obra?.escenas.length ? `Siguiente: escena ${sel + 1}` : '';
      el.className = 'obraEstado';
    } else {
      const sig = show.obra.escenas[show.i + 1];
      const luego = show.e.al_fin === 'repetir' ? 'se repite'
        : show.e.al_fin === 'siguiente' && sig ? `sigue la ${show.i + 2} sola` : 'para';
      const t = falta != null && isFinite(falta) ? ` · faltan ${fmt(Math.max(0, falta))}` : '';
      el.textContent = `▶ Escena ${show.i + 1}${show.deck.audio.paused ? ' (en pausa)' : ''}${t} · luego ${luego}`;
      el.className = 'obraEstado sonando';
    }
    $('#obraParar').disabled = !show;
  }

  // ---------- Modo (DJ / Teatro) ----------
  function ponerModo(m, avisar = true) {
    modo = m === 'teatro' ? 'teatro' : 'dj';
    store.set('cfg:modo', modo);
    document.querySelectorAll('.modos [data-modo]').forEach(b => b.classList.toggle('on', b.dataset.modo === modo));
    document.body.classList.toggle('modoTeatro', modo === 'teatro');
    Object.values(decks).forEach(renderMark); // las marcas de la escena solo se ven en modo Teatro
    if (modo === 'teatro' && !lib.cat.startsWith('obra:')) {
      const ultima = store.get('cfg:obra', null);
      const o = obras.find(x => x.id === ultima) || obras[0];
      if (o) abrir(o.id).then(filtrarBiblioteca);
    }
    if (avisar) toast(modo === 'teatro' ? `Modo Teatro: ${Teclas.etiqueta('trans')} = GO (siguiente escena) · ${Teclas.etiqueta('cut')} = parar` : 'Modo DJ');
  }

  // ---------- Eventos ----------
  function iniciar() {
    $('.modos').addEventListener('click', e => {
      const b = e.target.closest('[data-modo]');
      if (b) ponerModo(b.dataset.modo);
    });
    ponerModo(modo, false);

    $('#crearObra').addEventListener('click', crearDesdeCarpeta);
    $('#obraGo').addEventListener('click', () => { initAudio(); go(); });
    $('#obraParar').addEventListener('click', parar);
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
    iniciar, render, renderNav, abrir, abierta, moverSel, cargar, go, parar, detener, marcasDeck, marcarDeck,
    get modo() { return modo; },
  };
})();

Teatro.iniciar();
