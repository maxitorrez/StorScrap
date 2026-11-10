// Oracle Commerce / Endeca Experience Manager (p. ej. Coto): la ficha HTML es una SPA y los datos
// llegan en la misma URL con ?format=json, como registros com.endeca.infront.cartridge.model.Record.

import { absolutizar, parsearPrecio } from './util.js';

const CLASE_REGISTRO = /com\.endeca\.infront\.cartridge\.model\.Record/;
const PROFUNDIDAD_MAX = 15;

export function urlFormatoJson(url) {
  const u = new URL(url);
  u.searchParams.set('format', 'json');
  return u.href;
}

function registros(nodo, salida = [], profundidad = 0) {
  if (!nodo || typeof nodo !== 'object' || profundidad > PROFUNDIDAD_MAX) return salida;
  if (Array.isArray(nodo)) {
    for (const n of nodo) registros(n, salida, profundidad + 1);
    return salida;
  }
  if (CLASE_REGISTRO.test(nodo['@class'] ?? '') && nodo.attributes && typeof nodo.attributes === 'object') {
    salida.push(nodo);
    return salida; // los registros hijos (SKU de un producto) quedan dentro del producto
  }
  for (const v of Object.values(nodo)) registros(v, salida, profundidad + 1);
  return salida;
}

const primero = (a, ...claves) => {
  for (const c of claves) {
    const v = [].concat(a[c] ?? [])[0];
    if (v != null && String(v).trim()) return String(v).trim();
  }
  return null;
};

function aProducto(registro, urlPagina, esFicha) {
  const a = registro.attributes;
  const nombre = primero(a, 'product.displayName', 'sku.displayName', 'product.description');
  if (!nombre) return null;
  // En una ficha manda la URL pública de la página; en un listado, la de cada registro.
  const detalle = registro.detailsAction?.recordState;
  const url = !esFicha && typeof detalle === 'string' && detalle.startsWith('/') ? absolutizar(detalle, urlPagina) : urlPagina;
  const precio = parsearPrecio(primero(a, 'sku.activePrice', 'product.activePrice', 'sku.listPrice'));
  const cantidad = Number(primero(a, 'sku.quantity'));
  return {
    url,
    nombre,
    sku: primero(a, 'product.eanPrincipal', 'sku.ean', 'product.repositoryId', 'sku.repositoryId'),
    marca: primero(a, 'product.brand'),
    descripcion: null,
    categoria: primero(a, 'product.category'),
    precio: precio == null ? null : Math.round(precio * 100) / 100,
    moneda: null,
    disponibilidad: Number.isFinite(cantidad) ? (cantidad > 0 ? 'en_stock' : 'agotado') : 'desconocido',
    imagenes: [primero(a, 'product.largeImage.url', 'product.mediumImage.url', 'product.smallImage.url')].map((i) => absolutizar(i, urlPagina)).filter(Boolean),
    variantes: [],
  };
}

/** Productos de una respuesta ?format=json de Endeca (ficha o listado). [] si no es Endeca. */
export function extraerEndeca(json, urlPagina) {
  const vistos = new Set();
  const lista = registros(json);
  return lista
    .map((r) => aProducto(r, urlPagina, lista.length === 1))
    .filter((p) => p && !vistos.has(p.url) && vistos.add(p.url));
}
