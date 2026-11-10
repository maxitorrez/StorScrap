// Adaptador VTEX: usa la API pública de catálogo /api/catalog_system/pub/products/search (sin navegador).
// VTEX entrega como máximo 50 productos por pedido y unos 2500 por búsqueda; pasado ese tope
// se recorre el catálogo por categorías (fq=C:/id/).

import { absolutizar, esperar as esperarReal, limpiarHtml, texto, verificarBloqueo } from '../util.js';

const POR_PAGINA = 50;
const RUTA_BUSQUEDA = '/api/catalog_system/pub/products/search';
export const RUTA_VTEX = RUTA_BUSQUEDA;

function oferta(item) {
  const sellers = item?.sellers ?? [];
  const vendedor = sellers.find((s) => s.sellerDefault) ?? sellers[0];
  return vendedor?.commertialOffer ?? {};
}

export function normalizarVtex(p, base) {
  const nombre = texto(p?.productName);
  if (!nombre) return null;
  const url = absolutizar(p.link, base) ?? (p.linkText ? new URL(`/${p.linkText}/p`, base).href : null);
  if (!url) return null;
  const variantes = (p.items ?? []).map((item) => {
    const o = oferta(item);
    const disponible = (o.AvailableQuantity ?? 0) > 0 || o.IsAvailable === true;
    return { sku: texto(item.itemId), nombre: texto(item.name ?? item.nameComplete), precio: o.Price > 0 ? o.Price : null, disponibilidad: disponible ? 'en_stock' : 'agotado' };
  });
  const disponibles = variantes.filter((v) => v.disponibilidad === 'en_stock' && v.precio != null);
  const conPrecio = disponibles.length ? disponibles : variantes.filter((v) => v.precio != null);
  const categoria = (p.categories ?? [])[0]?.split('/').filter(Boolean).join(' > ') || null;
  return {
    url,
    nombre,
    sku: texto(p.productReference) ?? texto(p.productId),
    marca: texto(p.brand),
    descripcion: limpiarHtml(p.description),
    categoria,
    precio: conPrecio.length ? Math.min(...conPrecio.map((v) => v.precio)) : null,
    moneda: null,
    disponibilidad: !variantes.length ? 'desconocido' : variantes.some((v) => v.disponibilidad === 'en_stock') ? 'en_stock' : 'agotado',
    imagenes: [...new Set((p.items ?? []).flatMap((i) => (i.images ?? []).map((img) => absolutizar(img.imageUrl, base)).filter(Boolean)))],
    variantes,
  };
}

/** ¿La tienda expone la API pública de catálogo de VTEX? */
export async function esVtex(base, { fetch: fetchFn = fetch, headers = {} } = {}) {
  try {
    const r = await fetchFn(new URL(`${RUTA_BUSQUEDA}?_from=0&_to=0`, base).href, { headers, signal: AbortSignal.timeout(15_000) });
    if (!r.ok || !/json/i.test(r.headers.get('content-type') ?? '')) return false;
    const datos = await r.json();
    return Array.isArray(datos) && (datos.length === 0 || (datos[0] && 'productId' in datos[0] && 'items' in datos[0]));
  } catch {
    return false;
  }
}

/**
 * Descarga el catálogo de una tienda VTEX. Devuelve la cantidad de productos entregados a `alProducto`.
 */
export async function descargarVtex(base, opciones = {}) {
  const { fetch: fetchFn = fetch, esperar = esperarReal, demoraMs = 1000, max = Infinity, headers = {}, alPagina, alProducto, senal, log = () => {} } = opciones;
  const vistos = new Set();
  let pedidos = 0;

  async function pedir(url) {
    if (pedidos++ > 0 && demoraMs > 0) await esperar(demoraMs);
    const r = await fetchFn(url, { headers, signal: senal ? AbortSignal.any([senal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000) });
    verificarBloqueo(url, r.url, r.status);
    return r;
  }

  /** Recorre una búsqueda paginando; devuelve 'ok', 'max' o 'topado' (VTEX no deja pasar de ~2500). */
  async function recorrer(fq) {
    for (let desde = 0; !senal?.aborted; desde += POR_PAGINA) {
      const q = new URLSearchParams({ _from: String(desde), _to: String(desde + POR_PAGINA - 1) });
      if (fq) q.set('fq', fq);
      const url = new URL(`${RUTA_BUSQUEDA}?${q}`, base).href;
      const r = await pedir(url);
      if (r.status === 400) {
        const cuerpo = await r.text();
        if (/maximum number of items allowed in a search/i.test(cuerpo)) return 'topado';
        throw new Error(`VTEX ${url}: HTTP 400 ${cuerpo.slice(0, 120)}`);
      }
      if (!r.ok) throw new Error(`VTEX ${url}: HTTP ${r.status}`);
      const lote = await r.json();
      if (!Array.isArray(lote) || !lote.length) return 'ok';
      let nuevos = 0;
      for (const crudo of lote) {
        if (senal?.aborted) return 'ok';
        const p = normalizarVtex(crudo, base);
        if (!p || vistos.has(p.url)) continue;
        vistos.add(p.url);
        nuevos++;
        alProducto?.(p);
        if (vistos.size >= max) return 'max';
      }
      alPagina?.(Math.floor(desde / POR_PAGINA) + 1, nuevos);
      const total = Number(/\/(\d+)\s*$/.exec(r.headers.get('resources') ?? '')?.[1]);
      if (Number.isFinite(total) && desde + POR_PAGINA >= total) return 'ok';
    }
    return 'ok';
  }

  async function porCategorias(nodos, prefijo) {
    for (const nodo of nodos) {
      if (senal?.aborted || vistos.size >= max) return;
      const ruta = `${prefijo}/${nodo.id}`;
      const estado = await recorrer(`C:${ruta}/`);
      if (estado === 'max') return;
      if (estado === 'topado' && nodo.children?.length) await porCategorias(nodo.children, ruta);
    }
  }

  const estado = await recorrer(null);
  if (estado === 'topado' && !senal?.aborted) {
    log('  VTEX limita la búsqueda: se recorre por categorías');
    const r = await pedir(new URL('/api/catalog_system/pub/category/tree/3', base).href);
    if (!r.ok) throw new Error(`VTEX árbol de categorías: HTTP ${r.status}`);
    await porCategorias(await r.json(), '');
  }
  return vistos.size;
}
