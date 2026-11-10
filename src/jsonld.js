// Extrae productos de los bloques JSON-LD (schema.org) de una página.
// Es el método genérico: la mayoría de las tiendas lo publican para Google.

import {
  absolutizar,
  disponibilidadDeVariantes,
  normalizarDisponibilidad,
  parsearPrecio,
  precioMinimo,
  texto,
} from './util.js';
import { extraerMicrodata } from './microdata.js';

export { parsearPrecio, normalizarDisponibilidad };

const RE_SCRIPT = /<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi;

function tipos(nodo) {
  return [].concat(nodo['@type'] ?? []).map((t) => String(t).replace(/^.*[:/]/, ''));
}

function primeraOferta(offers) {
  const lista = [].concat(offers ?? []).filter((o) => o && typeof o === 'object');
  const o = lista[0];
  if (!o) return { precio: null, moneda: null, disponibilidad: 'desconocido' };
  const spec = [].concat(o.priceSpecification ?? [])[0] ?? {};
  return {
    precio: parsearPrecio(o.price ?? o.lowPrice ?? spec.price ?? null),
    moneda: texto(o.priceCurrency ?? spec.priceCurrency),
    disponibilidad: normalizarDisponibilidad(o.availability),
  };
}

function imagenes(image, base) {
  return [].concat(image ?? [])
    .map((i) => (typeof i === 'object' && i ? i.url ?? i.contentUrl : i))
    .map((i) => absolutizar(i, base))
    .filter(Boolean);
}

function aProducto(nodo, urlPagina) {
  const nombre = texto(nodo.name);
  if (!nombre) return null;
  const oferta = primeraOferta(nodo.offers);
  const variantes = [].concat(nodo.hasVariant ?? [])
    .filter((v) => v && typeof v === 'object')
    .map((v) => {
      const ov = primeraOferta(v.offers);
      return { sku: texto(v.sku), nombre: texto(v.name), precio: ov.precio, disponibilidad: ov.disponibilidad };
    });
  const esGrupo = tipos(nodo).includes('ProductGroup');
  const primeraVar = [].concat(nodo.hasVariant ?? [])[0];
  return {
    url: absolutizar(nodo.url, urlPagina) ?? urlPagina,
    nombre,
    sku: texto(esGrupo ? nodo.productGroupID ?? nodo.sku : nodo.sku ?? nodo.mpn),
    marca: texto(nodo.brand),
    descripcion: texto(nodo.description),
    categoria: texto(nodo.category),
    precio: oferta.precio ?? precioMinimo(variantes),
    moneda: oferta.moneda ?? (primeraVar ? primeraOferta(primeraVar.offers).moneda : null),
    disponibilidad: oferta.disponibilidad !== 'desconocido' ? oferta.disponibilidad : disponibilidadDeVariantes(variantes),
    imagenes: imagenes(nodo.image ?? primeraVar?.image, urlPagina),
    variantes,
  };
}

function recorrer(nodo, encontrados) {
  if (Array.isArray(nodo)) {
    for (const n of nodo) recorrer(n, encontrados);
    return;
  }
  if (!nodo || typeof nodo !== 'object') return;
  const t = tipos(nodo);
  if (t.includes('Product') || t.includes('ProductGroup')) {
    encontrados.push(nodo);
    return; // las variantes se tratan dentro del producto
  }
  for (const valor of Object.values(nodo)) recorrer(valor, encontrados);
}

/** Devuelve los productos (formato común de StorScrap) presentes en el HTML. */
export function extraerProductos(html, urlPagina) {
  if (typeof html !== 'string' || !html) return [];
  const nodos = [];
  for (const [, cuerpo] of html.matchAll(RE_SCRIPT)) {
    try {
      recorrer(JSON.parse(cuerpo.trim()), nodos);
    } catch {
      // bloque JSON-LD mal formado: se ignora
    }
  }
  const productos = nodos.map((n) => aProducto(n, urlPagina)).filter(Boolean);
  return productos.length ? productos : extraerMicrodata(html, urlPagina);
}
