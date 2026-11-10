// Adaptador Mercado Libre: API oficial (https://developers.mercadolibre.com.ar).
// Desde 2025 la API exige token incluso para buscar: se usa el token de aplicación
// (OAuth client_credentials) con las credenciales de una app creada por el usuario.

import { esperar as esperarReal, texto, verificarBloqueo } from '../util.js';

const API = 'https://api.mercadolibre.com';
const POR_PAGINA = 50;
const TOPE_OFFSET = 1000; // la búsqueda pública no deja pasar de offset+limit = 1000

const SITIOS = {
  'mercadolibre.com.ar': 'MLA',
  'mercadolibre.com.mx': 'MLM',
  'mercadolivre.com.br': 'MLB',
  'mercadolibre.cl': 'MLC',
  'mercadolibre.com.co': 'MCO',
  'mercadolibre.com.uy': 'MLU',
  'mercadolibre.com.pe': 'MPE',
  'mercadolibre.com.ve': 'MLV',
  'mercadolibre.com.ec': 'MEC',
};

/** Id de sitio de Mercado Libre para la URL (MLA, MLM…) o null si no es Mercado Libre. */
export function sitioMl(url) {
  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  for (const [dominio, id] of Object.entries(SITIOS)) if (host === dominio || host.endsWith(`.${dominio}`)) return id;
  return null;
}

/** Filtros de búsqueda a partir de la URL que pegó el usuario. */
export function consultaMl(url) {
  const u = new URL(url);
  if (u.searchParams.get('official_store_id')) return { official_store_id: u.searchParams.get('official_store_id') };
  const vendedor = /_CustId_(\d+)/i.exec(u.pathname);
  if (vendedor) return { seller_id: vendedor[1] };
  const categoria = /\/c\/(M[A-Z]{2}\d+)/.exec(u.pathname);
  if (categoria) return { category: categoria[1] };
  if (/^listado\./i.test(u.hostname)) {
    const termino = decodeURIComponent(u.pathname.split('/').filter(Boolean)[0] ?? '').split('_')[0].replace(/-/g, ' ').trim();
    if (termino) return { q: termino };
  }
  return {};
}

const https = (u) => (typeof u === 'string' ? u.replace(/^http:\/\//i, 'https://') : null);

export function normalizarMl(r) {
  const nombre = texto(r?.title);
  if (!nombre || !r.permalink) return null;
  const marca = (r.attributes ?? []).find((a) => a?.id === 'BRAND')?.value_name ?? null;
  return {
    url: https(r.permalink),
    nombre,
    sku: texto(r.id),
    marca: texto(marca),
    descripcion: null,
    categoria: texto(r.category_id),
    precio: typeof r.price === 'number' && r.price >= 0 ? r.price : null,
    moneda: texto(r.currency_id),
    disponibilidad: typeof r.available_quantity === 'number' ? (r.available_quantity > 0 ? 'en_stock' : 'agotado') : 'desconocido',
    imagenes: [https(r.thumbnail)].filter(Boolean),
    variantes: [],
  };
}

async function obtenerToken(apiBase, { clientId, clientSecret }, fetchFn, senal) {
  const r = await fetchFn(`${apiBase}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }).toString(),
    signal: senal ? AbortSignal.any([senal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
  });
  if (!r.ok) throw new Error(`Mercado Libre rechazó las credenciales de la aplicación (HTTP ${r.status}). Revise ML_CLIENT_ID y ML_CLIENT_SECRET`);
  const { access_token: token } = await r.json();
  if (!token) throw new Error('Mercado Libre no devolvió un token de acceso');
  return token;
}

/**
 * Descarga productos por la API oficial. Devuelve la cantidad entregada a `alProducto`.
 * Con una búsqueda/tienda/categoría recorre sus resultados (hasta 1000, límite de la API);
 * en la portada recorre las categorías principales del sitio.
 */
export async function descargarMl(url, opciones = {}) {
  const { fetch: fetchFn = fetch, esperar = esperarReal, demoraMs = 1000, max = Infinity, credenciales, apiBase = API, alProducto, alPagina, senal, log = () => {} } = opciones;
  const sitio = sitioMl(url);
  if (!sitio) throw new Error(`No es una URL de Mercado Libre: ${url}`);
  if (!credenciales?.clientId || !credenciales?.clientSecret) {
    throw new Error('Mercado Libre exige credenciales para su API: cree una aplicación en developers.mercadolibre.com.ar y defina ML_CLIENT_ID y ML_CLIENT_SECRET');
  }
  const token = await obtenerToken(apiBase, credenciales, fetchFn, senal);
  const encabezados = { authorization: `Bearer ${token}`, accept: 'application/json' };
  const vistos = new Set();
  let pedidos = 0;

  async function pedirJson(ruta) {
    if (pedidos++ > 0 && demoraMs > 0) await esperar(demoraMs);
    const destino = `${apiBase}${ruta}`;
    const r = await fetchFn(destino, { headers: encabezados, signal: senal ? AbortSignal.any([senal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000) });
    verificarBloqueo(destino, r.url, r.status === 403 ? 0 : r.status); // 403 de la API = permisos, no antibot
    if (r.status === 403) throw new Error('La API de Mercado Libre denegó el acceso con este token (permisos de la aplicación)');
    if (!r.ok) throw new Error(`Mercado Libre ${ruta}: HTTP ${r.status}`);
    return r.json();
  }

  async function recorrer(filtros) {
    for (let offset = 0; offset + POR_PAGINA <= TOPE_OFFSET && !senal?.aborted; offset += POR_PAGINA) {
      const q = new URLSearchParams({ ...filtros, offset: String(offset), limit: String(Math.min(POR_PAGINA, max - vistos.size)) });
      const datos = await pedirJson(`/sites/${sitio}/search?${q}`);
      const lote = datos?.results ?? [];
      for (const crudo of lote) {
        const p = normalizarMl(crudo);
        if (!p || vistos.has(p.sku)) continue;
        vistos.add(p.sku);
        alProducto?.(p);
        if (vistos.size >= max) return;
      }
      alPagina?.(offset / POR_PAGINA + 1, lote.length);
      const total = datos?.paging?.total ?? 0;
      if (!lote.length || offset + POR_PAGINA >= total) return;
    }
  }

  const filtros = consultaMl(url);
  if (Object.keys(filtros).length) {
    await recorrer(filtros);
  } else {
    log('  Mercado Libre: portada sin búsqueda, se recorren las categorías del sitio');
    for (const c of await pedirJson(`/sites/${sitio}/categories`)) {
      if (vistos.size >= max || senal?.aborted) break;
      await recorrer({ category: c.id });
    }
  }
  return vistos.size;
}
