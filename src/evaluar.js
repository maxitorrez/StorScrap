// Medición de cobertura: corre StorScrap sobre una lista de tiendas y clasifica el resultado de cada una.

const RE_SIN_DATOS = /sin productos|ninguna página de producto|ningún servicio|no se encontr/i;
const RE_ROBOTS = /robots\.txt/i;
// TLS que ningún cliente actual negocia (verificado también con Chromium) o dominio inexistente.
const RE_INACCESIBLE = /ERR_SSL_(VERSION_OR_CIPHER_MISMATCH|UNSUPPORTED_PROTOCOL)|TLS_ALERT_HANDSHAKE_FAILURE|ENOTFOUND/i;

/** Una URL por línea; ignora líneas vacías, comentarios (#) y duplicados. */
export function leerLista(texto) {
  const urls = String(texto)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  return [...new Set(urls)];
}

/** ok · bloqueo · inaccesible · prohibido (robots.txt) · sin_datos · error */
export function clasificar({ productos, bloqueada, motivo, excepcion }) {
  if (productos > 0) return 'ok';
  if (bloqueada) return 'bloqueo';
  if (RE_INACCESIBLE.test(motivo ?? '')) return 'inaccesible';
  if (excepcion) return 'error';
  if (RE_ROBOTS.test(motivo ?? '')) return 'prohibido';
  if (RE_SIN_DATOS.test(motivo ?? '')) return 'sin_datos';
  return 'error';
}

async function evaluarUna(url, scrapear, tiempoMaxMs) {
  const inicio = Date.now();
  const control = new AbortController();
  let temporizador;
  const limite = new Promise((_, mal) => {
    temporizador = setTimeout(() => {
      mal(new Error(`Tiempo agotado (${Math.round(tiempoMaxMs / 1000)} s)`)); // primero: gana la carrera
      control.abort();
    }, tiempoMaxMs);
  });
  try {
    const r = await Promise.race([scrapear(url, { senal: control.signal }), limite]);
    const fila = { url, metodo: r.metodo, productos: r.productos, errores: r.errores, bloqueada: !!r.bloqueada, motivo: r.motivo ?? null };
    return { ...fila, resultado: clasificar(fila), ms: Date.now() - inicio };
  } catch (e) {
    const fila = { url, metodo: null, productos: 0, errores: 1, bloqueada: false, motivo: e.message ?? String(e), excepcion: true };
    return { ...fila, resultado: clasificar(fila), ms: Date.now() - inicio };
  } finally {
    clearTimeout(temporizador);
  }
}

/**
 * Evalúa las tiendas con `concurrencia` corridas simultáneas (cada una en un dominio distinto).
 * @param {(url, {senal}) => Promise<{productos, metodo, bloqueada, errores, motivo}>} scrapear
 * @returns filas en el mismo orden que `urls`
 */
export async function evaluarTiendas(urls, { scrapear, concurrencia = 3, tiempoMaxMs = 180_000, alTerminar } = {}) {
  const filas = new Array(urls.length);
  let siguiente = 0;
  async function trabajador() {
    while (siguiente < urls.length) {
      const i = siguiente++;
      filas[i] = await evaluarUna(urls[i], scrapear, tiempoMaxMs);
      alTerminar?.(filas[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrencia, urls.length) }, trabajador));
  return filas;
}

export function resumir(filas) {
  const cuenta = (r) => filas.filter((f) => f.resultado === r).length;
  const r = {
    total: filas.length,
    ok: cuenta('ok'),
    bloqueo: cuenta('bloqueo'),
    inaccesible: cuenta('inaccesible'),
    prohibido: cuenta('prohibido'),
    sin_datos: cuenta('sin_datos'),
    error: cuenta('error'),
  };
  const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : 0);
  return {
    ...r,
    porcentaje: pct(r.ok, r.total),
    porcentajeSinBloqueo: pct(r.ok, r.total - r.bloqueo),
    // Lo que StorScrap puede extraer: sin las tiendas que bloquean ni las que nadie puede abrir.
    porcentajeAlcanzable: pct(r.ok, r.total - r.bloqueo - r.inaccesible),
  };
}
