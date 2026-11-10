// Lee sitemaps XML para descubrir las páginas de producto de una tienda.

import { decodificarEntidades } from './util.js';

const RE_LOC = /<loc>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/loc>/gi;

export function parsearSitemap(xml) {
  const vacio = { urls: [], sitemaps: [] };
  if (typeof xml !== 'string' || !xml) return vacio;
  const esIndice = /<sitemapindex[\s>]/i.test(xml);
  if (!esIndice && !/<urlset[\s>]/i.test(xml)) return vacio;
  const locs = [...xml.matchAll(RE_LOC)].map(([, loc]) => decodificarEntidades(loc.trim())).filter(Boolean);
  return esIndice ? { urls: [], sitemaps: locs } : { urls: locs, sitemaps: [] };
}

// /products/x, /producto/x, /p/x, /item/x, /articulo/x · VTEX: /nombre-del-producto/p
const PATRON_PRODUCTO = /\/(products?|productos?|p|item|articulo)\/[^/]+|\/[^/]+\/p\/?$/i;
// Salesforce Commerce Cloud: /nombre-del-producto/SKU123-C001.html (SKU en mayúsculas y con dígitos)
const PATRON_SFCC = /\/[^/]+\/(?=[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]{5,}\.html$/;
// PrestaShop /categoria/14337-nombre.html · Magento /categoria/nombre-19002.html (dentro de una carpeta)
const PATRON_HTML_ID = /\/[^/]+\/(\d{3,}-[^/]+|[^/]+-\d{3,})\.html$/i;

// Secciones con "producto" en la ruta que no son fichas de venta (LG: /ar/soporte/producto/…)
const RE_NO_PRODUCTO = /^(soporte|support|manuales?|manuals?|garantia|warranty|repuestos|descargas|downloads)$/i;

/** Heurística: ¿esta URL parece una página de producto? */
export function pareceProducto(url, patron) {
  try {
    const { pathname } = new URL(url);
    if (patron) return patron.test(pathname);
    if (pathname.split('/').some((s) => RE_NO_PRODUCTO.test(s))) return false;
    return PATRON_PRODUCTO.test(pathname) || PATRON_SFCC.test(pathname) || PATRON_HTML_ID.test(pathname);
  } catch {
    return false;
  }
}

// Se evalúa sobre el nombre del archivo, con límites de palabra: "sitemap" contiene "item".
const RE_SITEMAP_PRODUCTO = /(^|[^a-z])(products?|productos?|items?|skus?|catalog|catalogo|fichas?)([^a-z]|$)/i;
// Prefijo de país en la URL de la tienda: /ar/, /es-ar/, /es_ar/
const RE_PREFIJO_PAIS = /^\/([a-z]{2}(?:[_-][a-z]{2})?)\//i;
// En sitemaps de sitios multipaís también aparecen /africa_en/, /latin_en/…
const RE_SEGMENTO_PAIS = /^([a-z]{2}|[a-z]{2,10}[_-][a-z]{2})$/i;

/** Prefijo de país de una ruta (`/ar/`, `/es_ar/`), o null. */
export function prefijoPais(pathname) {
  const m = RE_PREFIJO_PAIS.exec(pathname);
  return m ? `/${m[1]}/` : null;
}

function esDeProductos(url) {
  const archivo = new URL(url).pathname.split('/').pop() ?? '';
  return RE_SITEMAP_PRODUCTO.test(archivo);
}

/** ¿El sitemap es de otro país? (primer segmento con forma de país y distinto del prefijo) */
function deOtroPais(url, prefijo) {
  const segmentos = new URL(url).pathname.split('/').filter(Boolean);
  if (segmentos.length < 2 || !RE_SEGMENTO_PAIS.test(segmentos[0])) return false;
  return `/${segmentos[0]}/`.toLowerCase() !== prefijo.toLowerCase();
}

/**
 * Ordena sitemaps: primero los de productos. Con `prefijo` (/ar/) descarta los de otros países
 * y conserva los globales (sin prefijo de país).
 */
export function ordenarSitemaps(sitemaps, prefijo = null) {
  const lista = prefijo ? sitemaps.filter((s) => !deOtroPais(s, prefijo)) : [...sitemaps];
  return [...lista.filter(esDeProductos), ...lista.filter((s) => !esDeProductos(s))];
}
