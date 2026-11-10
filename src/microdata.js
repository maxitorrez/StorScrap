// Extrae productos marcados con microdata schema.org (itemscope / itemtype / itemprop).
// Respaldo para fichas sin JSON-LD. Recorre las etiquetas con una pila, sin dependencias.

import { absolutizar, decodificarEntidades, normalizarDisponibilidad, parsearPrecio } from './util.js';

const VACIAS = new Set(['meta', 'link', 'img', 'br', 'hr', 'input', 'source', 'area', 'base', 'col', 'embed', 'param', 'track', 'wbr']);
const RE_ETIQUETA = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const RE_ATRIBUTO = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const MAX_HTML = 5 * 1024 * 1024;

function atributos(texto) {
  const a = {};
  for (const [, nombre, d, s, sin] of texto.matchAll(RE_ATRIBUTO)) a[nombre.toLowerCase()] = decodificarEntidades(d ?? s ?? sin ?? '');
  return a;
}

const tipoDe = (attrs) => (attrs.itemtype ?? '').trim().split(/\s+/)[0].replace(/^.*[/#]/, '');

function agregar(item, prop, valor) {
  for (const p of prop.split(/\s+/).filter(Boolean)) (item.props[p] ??= []).push(valor);
}

/** Árbol de ítems microdata del documento: [{tipo, props: {nombre: [valor | ítem]}}] */
function leerItems(html) {
  const raices = [];
  const pila = []; // {etiqueta, item (si abre un itemscope), pendiente: {item, prop, inicio} (texto)}
  const actual = () => {
    for (let i = pila.length - 1; i >= 0; i--) if (pila[i].item) return pila[i].item;
    return null;
  };
  for (const m of html.matchAll(RE_ETIQUETA)) {
    const [todo, cierre, nombreCrudo, resto] = m;
    const etiqueta = nombreCrudo.toLowerCase();
    if (etiqueta === 'script' || etiqueta === 'style') continue;
    if (cierre) {
      const i = pila.map((e) => e.etiqueta).lastIndexOf(etiqueta);
      if (i === -1) continue;
      for (const e of pila.splice(i)) {
        if (e.pendiente) {
          const texto = decodificarEntidades(html.slice(e.pendiente.inicio, m.index).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
          agregar(e.pendiente.item, e.pendiente.prop, texto);
        }
      }
      continue;
    }
    const attrs = atributos(resto);
    const padre = actual();
    const vacia = VACIAS.has(etiqueta) || resto.trim().endsWith('/');
    const entrada = { etiqueta };
    if ('itemscope' in attrs) {
      const item = { tipo: tipoDe(attrs), props: {} };
      if (attrs.itemprop && padre) agregar(padre, attrs.itemprop, item);
      else raices.push(item);
      entrada.item = item;
    } else if (attrs.itemprop && padre) {
      const directo = attrs.content ?? (['link', 'a', 'area'].includes(etiqueta) ? attrs.href : undefined) ?? (['img', 'source', 'embed'].includes(etiqueta) ? attrs.src : undefined) ?? (etiqueta === 'time' ? attrs.datetime : undefined);
      if (directo !== undefined) agregar(padre, attrs.itemprop, directo);
      else if (!vacia) entrada.pendiente = { item: padre, prop: attrs.itemprop, inicio: m.index + todo.length };
    }
    if (!vacia) pila.push(entrada);
  }
  // Etiquetas sin cerrar (HTML truncado): el texto pendiente llega hasta el final.
  for (const e of pila) {
    if (e.pendiente) agregar(e.pendiente.item, e.pendiente.prop, decodificarEntidades(html.slice(e.pendiente.inicio).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim());
  }
  return raices;
}

function todosLosProductos(items, salida = []) {
  for (const item of items) {
    if (/^(Product|ProductGroup|IndividualProduct|ProductModel)$/i.test(item.tipo)) salida.push(item);
    else for (const valores of Object.values(item.props)) todosLosProductos(valores.filter((v) => typeof v === 'object'), salida);
  }
  return salida;
}

const primero = (item, ...props) => {
  for (const p of props) {
    const v = item?.props[p]?.find((x) => (typeof x === 'string' ? x.trim() : x));
    if (v !== undefined) return v;
  }
  return undefined;
};
const textoDe = (v) => (typeof v === 'string' ? v.trim() || null : v && typeof v === 'object' ? textoDe(primero(v, 'name')) : null);

// Magento publica el precio con 6 decimales (659.897701); se guarda en centavos.
const redondear = (n) => (n == null ? null : Math.round(n * 100) / 100);

function aProducto(item, urlPagina) {
  const nombre = textoDe(primero(item, 'name'));
  if (!nombre) return null;
  const oferta = [].concat(item.props.offers ?? []).find((o) => typeof o === 'object') ?? null;
  const fuente = (p) => primero(oferta, p) ?? primero(item, p);
  const url = absolutizar(textoDe(primero(item, 'url')), urlPagina);
  return {
    url: url && /^https?:/i.test(url) ? url : urlPagina,
    nombre,
    sku: textoDe(primero(item, 'sku', 'productID', 'mpn', 'gtin13', 'gtin')),
    marca: textoDe(primero(item, 'brand', 'manufacturer')),
    descripcion: textoDe(primero(item, 'description')),
    categoria: textoDe(primero(item, 'category')),
    precio: redondear(parsearPrecio(textoDe(fuente('price') ?? fuente('lowPrice')))),
    moneda: textoDe(fuente('priceCurrency')),
    disponibilidad: normalizarDisponibilidad(textoDe(fuente('availability')) ?? undefined),
    imagenes: [...new Set((item.props.image ?? []).map((i) => absolutizar(typeof i === 'object' ? textoDe(primero(i, 'url', 'contentUrl')) : i, urlPagina)).filter(Boolean))],
    variantes: [],
  };
}

/** Productos (formato común de StorScrap) marcados con microdata schema.org. */
export function extraerMicrodata(html, urlPagina) {
  if (typeof html !== 'string' || !/itemscope/i.test(html)) return [];
  const items = leerItems(html.length > MAX_HTML ? html.slice(0, MAX_HTML) : html);
  return todosLosProductos(items)
    .map((i) => aProducto(i, urlPagina))
    .filter(Boolean);
}
