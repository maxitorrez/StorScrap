// Adaptador WooCommerce: API pública de la tienda (Store API) /wp-json/wc/store/v1/products, sin navegador.

import { absolutizar, decodificarEntidades, esperar as esperarReal, limpiarHtml, texto, verificarBloqueo } from '../util.js';

export const RUTA_WOO = '/wp-json/wc/store/v1/products';
const POR_PAGINA = 100;

function precioWoo(prices) {
  if (!prices || prices.price == null || prices.price === '') return null;
  const n = Number(prices.price);
  if (!Number.isFinite(n) || n < 0) return null;
  const unidad = Number(prices.currency_minor_unit ?? 2);
  return n / 10 ** (Number.isFinite(unidad) ? unidad : 2);
}

export function normalizarWoo(p, base) {
  const nombre = texto(p?.name ? decodificarEntidades(String(p.name)) : null);
  const url = absolutizar(p?.permalink, base);
  if (!nombre || !url || !/^https?:/i.test(url)) return null;
  const nombres = (lista) => (Array.isArray(lista) ? lista.map((x) => texto(x?.name ? decodificarEntidades(x.name) : null)).filter(Boolean) : []);
  return {
    url,
    nombre,
    sku: texto(p.sku) ?? texto(p.id),
    marca: nombres(p.brands)[0] ?? null,
    descripcion: limpiarHtml(p.short_description || p.description),
    categoria: nombres(p.categories)[0] ?? null,
    precio: precioWoo(p.prices),
    moneda: texto(p.prices?.currency_code),
    disponibilidad: p.is_in_stock === true ? 'en_stock' : p.is_in_stock === false ? 'agotado' : 'desconocido',
    imagenes: (p.images ?? []).map((i) => absolutizar(i?.src, base)).filter(Boolean),
    variantes: [],
  };
}

/** ¿La tienda expone la Store API de WooCommerce? */
export async function esWoo(base, { fetch: fetchFn = fetch, headers = {} } = {}) {
  try {
    const r = await fetchFn(new URL(`${RUTA_WOO}?per_page=1`, base).href, { headers, signal: AbortSignal.timeout(15_000) });
    if (!r.ok || !/json/i.test(r.headers.get('content-type') ?? '')) return false;
    const datos = JSON.parse((await r.text()).replace(/^﻿/, ''));
    return Array.isArray(datos) && (datos.length === 0 || (datos[0] && 'permalink' in datos[0] && 'prices' in datos[0]));
  } catch {
    return false;
  }
}

/** Descarga el catálogo paginando la Store API. Devuelve la cantidad de productos entregados. */
export async function descargarWoo(base, opciones = {}) {
  const { fetch: fetchFn = fetch, esperar = esperarReal, demoraMs = 1000, max = Infinity, headers = {}, alPagina, alProducto, senal } = opciones;
  const vistos = new Set();
  for (let pagina = 1; !senal?.aborted; pagina++) {
    if (pagina > 1 && demoraMs > 0) await esperar(demoraMs);
    const url = new URL(`${RUTA_WOO}?per_page=${POR_PAGINA}&page=${pagina}`, base).href;
    const r = await fetchFn(url, { headers, signal: senal ? AbortSignal.any([senal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000) });
    verificarBloqueo(url, r.url, r.status);
    if (r.status === 400 && pagina > 1) break; // WooCommerce responde 400 al pedir una página inexistente
    if (!r.ok) throw new Error(`WooCommerce ${url}: HTTP ${r.status}`);
    const lote = JSON.parse((await r.text()).replace(/^﻿/, ''));
    if (!Array.isArray(lote) || !lote.length) break;
    let nuevos = 0;
    for (const crudo of lote) {
      if (senal?.aborted) return vistos.size;
      const p = normalizarWoo(crudo, base);
      if (!p || vistos.has(p.url)) continue;
      vistos.add(p.url);
      nuevos++;
      alProducto?.(p);
      if (vistos.size >= max) return vistos.size;
    }
    alPagina?.(pagina, nuevos);
    const totalPaginas = Number(r.headers.get('x-wp-totalpages'));
    // Sin encabezado de total se sigue hasta una página vacía (la tienda puede limitar per_page).
    if ((Number.isFinite(totalPaginas) && totalPaginas > 0 && pagina >= totalPaginas) || !nuevos) break;
  }
  return vistos.size;
}
