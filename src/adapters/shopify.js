// Adaptador Shopify: usa el endpoint público /products.json (sin navegador).

import { disponibilidadDeVariantes, esperar as esperarReal, limpiarHtml, parsearPrecio, precioMinimo, texto } from '../util.js';

export function normalizarShopify(p, base) {
  const variantes = (p.variants ?? []).map((v) => ({
    sku: texto(v.sku),
    nombre: texto(v.title),
    precio: parsearPrecio(v.price),
    disponibilidad: v.available === true ? 'en_stock' : v.available === false ? 'agotado' : 'desconocido',
  }));
  return {
    url: new URL(`/products/${p.handle}`, base).href,
    nombre: texto(p.title),
    sku: variantes[0]?.sku ?? null,
    marca: texto(p.vendor),
    descripcion: limpiarHtml(p.body_html),
    categoria: texto(p.product_type),
    precio: precioMinimo(variantes),
    moneda: null,
    disponibilidad: disponibilidadDeVariantes(variantes),
    imagenes: (p.images ?? []).map((i) => i.src).filter(Boolean),
    variantes,
  };
}

/** ¿La tienda expone /products.json de Shopify? */
export async function esShopify(base, { fetch: fetchFn = fetch, headers = {} } = {}) {
  try {
    const r = await fetchFn(new URL('/products.json?limit=1', base).href, { headers });
    if (!r.ok) return false;
    const datos = await r.json();
    return Array.isArray(datos?.products);
  } catch {
    return false;
  }
}

/** Descarga el catálogo completo paginando /products.json. */
export async function descargarShopify(base, opciones = {}) {
  const { fetch: fetchFn = fetch, esperar = esperarReal, demoraMs = 1000, max = Infinity, headers = {}, alPagina, alProducto, senal } = opciones;
  const productos = [];
  for (let pagina = 1; !senal?.aborted; pagina++) {
    const url = new URL(`/products.json?limit=250&page=${pagina}`, base).href;
    const r = await fetchFn(url, { headers, signal: senal });
    if (!r.ok) throw new Error(`Shopify ${url}: HTTP ${r.status}`);
    const lote = (await r.json())?.products ?? [];
    if (!lote.length) break;
    alPagina?.(pagina, lote.length);
    for (const p of lote) {
      if (senal?.aborted) return productos;
      const normalizado = normalizarShopify(p, base);
      productos.push(normalizado);
      alProducto?.(normalizado);
      if (productos.length >= max) return productos;
    }
    await esperar(demoraMs);
  }
  return productos;
}
