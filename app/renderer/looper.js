'use strict';
// Looper de un deck (AudioWorklet: corre dentro del motor de audio, con precisión de muestra).
// Entrada y salida de 10 canales: 0-1 el original, 2-9 los stems (los 8 canales de stems.opus). Así el loop
// repite todo, y los botones de stems, que van después, siguen funcionando mientras suena el loop.
//
// - Siempre graba lo último que sonó (anillo de `segundos`), para poder empezar el loop en un golpe que ya pasó.
// - {cmd:'loop', ini, fin}: frames absolutos. Lo de vivo sigue sonando hasta `fin` (la primera vuelta es la
//   canción misma); desde ahí repite [ini, fin) sin fin. Mientras repite deja de grabar, así el tramo no se pisa.
// - {cmd:'largo', L}: acorta el loop que suena (en frames, ≤ lo grabado) sin perder el compás.
// - {cmd:'salir', en}: en el frame `en` vuelve a lo de vivo (con fundido). {cmd:'cortar'}: lo mismo, ya.
// Las uniones (vuelta del loop, entrada y salida) llevan un fundido de ~5 ms para que no haya clics.
// - {cmd:'medir', umbral, id}: compara lo de vivo (el reproductor, silenciado) con lo grabado y responde
//   {ev:'medida', ms, calidad, salio}; si está a ≤ umbral ms, sale del loop ahí mismo (no depende del reloj
//   de Chrome, que no es confiable justo después de saltar o cambiar la velocidad).
// Responde {ev:'aceptado'|'rechazado', id} y {ev:'largo', origen, L} (origen = frame donde empieza una vuelta).
const CANALES = 10;
const X = 256; // muestras de fundido en las uniones (~5 ms)
const MED_N = 8192;     // muestras que se comparan al medir el desfase (~170 ms)
const MED_BUSCA = 12000; // se busca hasta ±250 ms (a 48 kHz; menos si el loop es corto)
const DEC = 8;           // búsqueda gruesa con la señal reducida de a 8

// Frame más viejo que todavía está en el anillo
const f0Grab = lp => Math.max(0, lp.ultimoGrabado - lp.n + 256);

class Looper extends AudioWorkletProcessor {
  constructor(opciones) {
    super();
    this.n = Math.ceil((opciones.processorOptions?.segundos || 20) * sampleRate);
    this.ring = Array.from({ length: CANALES }, () => new Float32Array(this.n));
    this.validoDesde = 0;  // primer frame grabado sin interrupción
    this.ultimoGrabado = 0;
    this.reanudar = false; // al terminar un loop, la grabación vuelve a empezar
    this.loop = null;      // { ini, hasta, origen, L }: grabado [ini, hasta); repite desde `origen` cada L frames
    this.salida = null;    // { en }
    this.medicion = null;  // ver 'medir'
    this.port.onmessage = e => this.orden(e.data || {});
  }

  orden(m) {
    const ahora = currentFrame;
    if (m.cmd === 'loop') {
      const ini = Math.round(m.ini), fin = Math.round(m.fin);
      const ok = fin > ini && ini - X >= this.validoDesde && ini - X >= ahora - this.n + 256
        && fin - (ini - X) <= this.n - 256 && fin > ahora && !this.loop;
      if (!ok) return this.port.postMessage({ ev: 'rechazado', id: m.id });
      this.loop = { ini, hasta: fin, origen: fin, L: fin - ini };
      this.salida = null;
      this.port.postMessage({ ev: 'aceptado', id: m.id });
    } else if (m.cmd === 'largo') {
      const lp = this.loop, L = Math.round(m.L);
      if (!lp || !(L > X) || L > lp.hasta - lp.ini) return;
      if (ahora >= lp.origen) {
        const p = (ahora - lp.origen) % lp.L;  // fase actual; se conserva dentro del largo nuevo
        lp.origen = ahora - (p % L);
      } else if (lp.ini + L > ahora + 128) {
        lp.origen = lp.hasta = lp.ini + L;      // aún en la primera vuelta: repite antes
      } else {
        lp.origen = ahora - ((ahora - lp.ini) % L); // la primera vuelta ya pasó el largo nuevo
        lp.hasta = ahora;
      }
      lp.L = L;
      this.port.postMessage({ ev: 'largo', origen: lp.origen, L });
    } else if (m.cmd === 'salir') {
      if (this.loop && !this.salida) this.salida = { en: Math.max(Math.round(m.en), ahora) };
      this.medicion = null;
    } else if (m.cmd === 'cortar') {
      if (this.loop) this.salida = { en: ahora };
      this.medicion = null;
    } else if (m.cmd === 'medir') {
      // ¿Cuánto está corrido lo de vivo (el reproductor, silenciado) respecto del loop? Se capta un tramo y se
      // compara con lo grabado. Con `umbral` (ms), si está dentro se sale del loop ahí mismo (sin esperar mensajes).
      if (this.loop && !this.salida && ahora >= this.loop.origen) {
        this.medicion = { fase: 'captando', f0: null, i: 0, vivo: new Float32Array(MED_N), umbral: m.umbral ?? null, id: m.id };
      }
    }
  }

  // --- Medición del desfase de lo de vivo contra el loop (se reparte en varios bloques de audio) ---
  captar(ent, nf, f0) {
    const md = this.medicion;
    for (let i = 0; i < nf && md.i < MED_N; i++) {
      if (md.f0 == null) md.f0 = f0 + i;
      md.vivo[md.i++] = (ent[0] ? ent[0][i] : 0) + (ent[1] ? ent[1][i] : 0);
    }
    if (md.i < MED_N) return;
    // Dónde debería estar ese tramo dentro de lo grabado si lo de vivo coincidiera con el loop
    const lp = this.loop, p0 = (md.f0 - lp.origen) % lp.L;
    const e0 = lp.ini + p0;
    // Cuánto se puede buscar sin salirse de lo grabado (antes de `ini` también vale: es la canción que sonó justo
    // antes del loop) y sin que lo captado cruce una vuelta. Con loops cortos se busca menos.
    const libre = Math.min(MED_BUSCA, lp.hasta - (e0 + MED_N), e0 - Math.max(this.validoDesde, f0Grab(this)));
    const busca = Math.floor(libre / DEC) * DEC;
    if (busca < 1600 || p0 + MED_N > lp.L) {
      this.medicion = null;
      return this.port.postMessage({ ev: 'medida', id: md.id, sinDatos: true });
    }
    // Copia (mono, y reducida de a DEC para la búsqueda gruesa) de lo grabado alrededor de e0
    const R0 = this.ring[0], R1 = this.ring[1], n = this.n, largo = MED_N + 2 * busca;
    const rec = new Float32Array(largo);
    for (let j = 0; j < largo; j++) { const k = (e0 - busca + j) % n; rec[j] = R0[k] + R1[k]; }
    const red = x => { const y = new Float32Array(Math.floor(x.length / DEC)); for (let j = 0; j < y.length; j++) { let s = 0; for (let q = 0; q < DEC; q++) s += x[DEC * j + q]; y[j] = s; } return y; };
    Object.assign(md, { fase: 'calculando', busca, rec, vivoR: red(md.vivo), recR: red(rec), lag: -busca / DEC, mejor: -Infinity, mejorLag: 0 });
  }
  calcular() {
    const md = this.medicion, BR = md.busca / DEC, v = md.vivoR, r = md.recR;
    // Búsqueda gruesa: unas cuantas posiciones por bloque, para no cargar el hilo de audio
    for (let k = 0; k < 96 && md.lag <= BR; k++, md.lag++) {
      let s = 0;
      const base = BR + md.lag;
      for (let j = 0; j < v.length; j++) s += v[j] * r[base + j];
      if (s > md.mejor) { md.mejor = s; md.mejorLag = md.lag; }
    }
    if (md.lag <= BR) return;
    // Afinado a la muestra alrededor del mejor
    const V = md.vivo, R = md.rec, B = md.busca;
    let mejor = -Infinity, lag0 = md.mejorLag * DEC;
    for (let lag = md.mejorLag * DEC - 12; lag <= md.mejorLag * DEC + 12; lag++) {
      if (lag < -B || lag > B) continue;
      let s = 0;
      for (let j = 0; j < MED_N; j++) s += V[j] * R[B + lag + j];
      if (s > mejor) { mejor = s; lag0 = lag; }
    }
    // Calidad: correlación normalizada (en un pasaje casi en silencio la medida no sirve)
    let ev = 0, er = 0;
    for (let j = 0; j < MED_N; j++) { ev += V[j] * V[j]; er += R[B + lag0 + j] ** 2; }
    const calidad = ev > 1e-6 && er > 1e-6 ? mejor / Math.sqrt(ev * er) : 0;
    const ms = (lag0 / sampleRate) * 1000; // positivo = lo de vivo va adelantado
    const sale = md.umbral != null && calidad > 0.6 && Math.abs(ms) <= md.umbral && !!this.loop && !this.salida;
    if (sale) this.salida = { en: currentFrame };
    this.medicion = null;
    this.port.postMessage({ ev: 'medida', id: md.id, ms, calidad, salio: sale });
  }

  // Valor del loop para el frame f (≥ origen), con fundido en la vuelta hacia lo que había antes de `ini`
  valorLoop(c, f) {
    const lp = this.loop, R = this.ring[c], n = this.n;
    const p = (f - lp.origen) % lp.L;
    let v = R[(lp.ini + p) % n];
    if (p >= lp.L - X) {
      const w = (p - (lp.L - X)) / X;
      v = v * (1 - w) + R[(lp.ini - X + (p - (lp.L - X))) % n] * w;
    }
    return v;
  }

  process(inputs, outputs) {
    const ent = inputs[0] || [], sal = outputs[0];
    const nf = sal[0].length, f0 = currentFrame, n = this.n, R = this.ring;
    if (this.medicion) {
      if (!this.loop) this.medicion = null;
      else if (this.medicion.fase === 'captando') this.captar(ent, nf, f0);
      else this.calcular();
    }
    for (let i = 0; i < nf; i++) {
      const f = f0 + i, lp = this.loop;
      // Grabar (salvo mientras el loop repite)
      if (!lp || f < lp.hasta) {
        if (this.reanudar) { this.validoDesde = f; this.reanudar = false; }
        this.ultimoGrabado = f;
        const k = f % n;
        for (let c = 0; c < CANALES; c++) R[c][k] = ent[c] ? ent[c][i] : 0;
      }
      for (let c = 0; c < CANALES; c++) {
        const vivo = ent[c] ? ent[c][i] : 0;
        let v = vivo;
        if (lp) {
          if (f >= lp.origen) v = this.valorLoop(c, f);
          else if (f >= lp.origen - X) {
            // Primera vuelta: lo de vivo se funde hacia lo que había justo antes de `ini`
            const w = (f - (lp.origen - X)) / X;
            v = vivo * (1 - w) + R[c][(lp.ini - X + (f - (lp.origen - X))) % n] * w;
          }
          if (this.salida && f >= this.salida.en) {
            const w = Math.min(1, (f - this.salida.en) / X);
            v = v * (1 - w) + vivo * w;
          }
        }
        if (sal[c]) sal[c][i] = v;
      }
      if (lp && this.salida && f >= this.salida.en + X) {
        this.loop = null; this.salida = null; this.reanudar = true;
        this.port.postMessage({ ev: 'fuera' });
      }
    }
    return true;
  }
}

registerProcessor('looper', Looper);
