// Método "red": detecta, entre las respuestas JSON que la página pide por XHR/fetch,
// los servicios que devuelven productos; los normaliza y calcula el pedido de la página siguiente.

import { absolutizar, normalizarDisponibilidad, parsearPrecio, texto } from './util.js';

const PROFUNDIDAD_MAX = 12;
const MIN_FRACCION = 0.6; // proporción de elementos que deben parecer productos

const CAMPOS = {
  nombre: ['name', 'title', 'nombre', 'titulo', 'productName', 'product_name', 'displayName', 'productTitle'],
  precio: ['price', 'precio', 'salePrice', 'sale_price', 'finalPrice', 'final_price', 'currentPrice', 'bestPrice', 'Price', 'priceValue', 'amount'],
  moneda: ['currency', 'currencyCode', 'currency_id', 'priceCurrency', 'moneda'],
  id: ['sku', 'SKU', 'productId', 'product_id', 'itemId', 'item_id', 'id', 'code', 'codigo', 'ref', 'reference'],
  marca: ['brand', 'brandName', 'marca', 'vendor', 'manufacturer'],
  categoria: ['category', 'categoryName', 'categoria', 'product_type', 'productType'],
  imagen: ['images', 'image', 'imagenes', 'imagen', 'thumbnail', 'picture', 'pictures', 'img', 'imageUrl', 'image_url', 'photos'],
  url: ['url', 'link', 'permalink', 'href', 'productUrl', 'product_url', 'canonicalUrl'],
  descripcion: ['description', 'descripcion', 'shortDescription', 'body_html'],
};
const CLAVES_RECONOCIDAS = ['nombre', 'precio', 'moneda', 'id', 'marca', 'categoria', 'imagen', 'url'];

const PARAM_PAGINA = ['page', 'pagina', 'p', 'pg', 'pageNumber', 'page_number', 'currentPage', 'pageIndex', 'numeroPagina'];
const PARAM_DESPLAZAMIENTO = ['offset', 'from', '_from', 'start', 'skip', 'desde'];
const PARAM_HASTA = ['_to', 'to', 'end', 'hasta'];

const esObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function primerCampo(obj, claves) {
  for (const c of claves) if (obj[c] !== undefined && obj[c] !== null && obj[c] !== '') return obj[c];
  return undefined;
}

function textoPlano(valor) {
  if (valor == null) return null;
  if (esObjeto(valor)) return texto(valor.name ?? valor.title ?? valor.nombre ?? valor.value ?? null);
  if (Array.isArray(valor)) return textoPlano(valor[0]);
  if (typeof valor === 'boolean') return null;
  return texto(valor);
}

function precioDe(valor) {
  if (valor == null) return null;
  if (Array.isArray(valor)) return precioDe(valor[0]);
  if (esObjeto(valor)) return precioDe(primerCampo(valor, ['amount', 'value', 'current', 'price', 'final', 'sale', 'min', 'centAmount']));
  return parsearPrecio(valor);
}

function monedaDe(obj) {
  const directa = primerCampo(obj, CAMPOS.moneda);
  if (typeof directa === 'string') return directa.trim() || null;
  const precio = primerCampo(obj, CAMPOS.precio);
  if (esObjeto(precio)) {
    const m = primerCampo(precio, CAMPOS.moneda);
    if (typeof m === 'string') return m.trim() || null;
  }
  return null;
}

function urlSegura(valor, base) {
  const abs = absolutizar(typeof valor === 'string' ? valor : null, base);
  return abs && /^https?:/i.test(abs) ? abs : null;
}

function imagenesDe(valor, base) {
  return [].concat(valor ?? [])
    .map((i) => (esObjeto(i) ? i.src ?? i.url ?? i.href ?? i.large ?? i.medium ?? null : i))
    .map((i) => urlSegura(i, base))
    .filter(Boolean);
}

function disponibilidadDe(obj) {
  for (const c of ['available', 'inStock', 'in_stock', 'isAvailable', 'disponible']) {
    if (typeof obj[c] === 'boolean') return obj[c] ? 'en_stock' : 'agotado';
  }
  for (const c of ['stock', 'quantity', 'inventory', 'inventory_quantity', 'availableQuantity']) {
    if (typeof obj[c] === 'number') return obj[c] > 0 ? 'en_stock' : 'agotado';
  }
  const texto = primerCampo(obj, ['availability', 'disponibilidad', 'stockStatus', 'stock_status', 'status']);
  return typeof texto === 'string' ? normalizarDisponibilidad(texto.replace(/[\s_-]/g, '')) : 'desconocido';
}

/** Cuántos campos de producto reconocidos tiene un objeto (0 si no tiene nombre). */
function camposReconocidos(obj) {
  if (!esObjeto(obj) || textoPlano(primerCampo(obj, CAMPOS.nombre)) == null) return 0;
  return CLAVES_RECONOCIDAS.filter((k) => primerCampo(obj, CAMPOS[k]) !== undefined).length;
}

const pareceProducto = (obj) => {
  if (camposReconocidos(obj) < 2) return false;
  return primerCampo(obj, CAMPOS.precio) !== undefined || primerCampo(obj, CAMPOS.id) !== undefined;
};

/**
 * Busca, dentro de una respuesta JSON, las listas cuyos elementos parecen productos.
 * @returns {{ruta: string[], items: object[], puntaje: number}[]} ordenadas de mayor a menor puntaje
 */
export function buscarListas(json) {
  const listas = [];
  const pila = [{ nodo: json, ruta: [] }];
  while (pila.length) {
    const { nodo, ruta } = pila.pop();
    if (ruta.length > PROFUNDIDAD_MAX) continue;
    if (Array.isArray(nodo)) {
      const objetos = nodo.filter(esObjeto);
      if (objetos.length) {
        const productos = objetos.filter(pareceProducto);
        if (productos.length / nodo.length >= MIN_FRACCION) {
          const riqueza = productos.reduce((s, o) => s + camposReconocidos(o), 0) / productos.length;
          listas.push({ ruta, items: nodo, puntaje: productos.length * riqueza });
          continue; // no se buscan listas dentro de los productos (variantes, imágenes)
        }
      }
      nodo.forEach((hijo, i) => pila.push({ nodo: hijo, ruta: [...ruta, i] }));
    } else if (esObjeto(nodo)) {
      for (const [clave, hijo] of Object.entries(nodo)) if (hijo && typeof hijo === 'object') pila.push({ nodo: hijo, ruta: [...ruta, clave] });
    }
  }
  return listas.sort((a, b) => b.puntaje - a.puntaje);
}

export function valorEnRuta(json, ruta) {
  let nodo = json;
  for (const clave of ruta) {
    if (nodo == null || typeof nodo !== 'object') return undefined;
    nodo = nodo[clave];
  }
  return nodo;
}

/** Convierte un elemento de la respuesta del servicio al formato común de StorScrap. */
export function aProductoApi(obj, { base }) {
  if (!esObjeto(obj)) return null;
  const nombre = textoPlano(primerCampo(obj, CAMPOS.nombre));
  if (!nombre) return null;
  const id = textoPlano(primerCampo(obj, CAMPOS.id));
  const url = urlSegura(primerCampo(obj, CAMPOS.url), base) ?? (id ? `${new URL(base).href.split('#')[0]}#producto-${encodeURIComponent(id)}` : null);
  if (!url) return null;
  return {
    url,
    nombre,
    sku: id,
    marca: textoPlano(primerCampo(obj, CAMPOS.marca)),
    descripcion: textoPlano(primerCampo(obj, CAMPOS.descripcion)),
    categoria: textoPlano(primerCampo(obj, CAMPOS.categoria)),
    precio: precioDe(primerCampo(obj, CAMPOS.precio)),
    moneda: monedaDe(obj),
    disponibilidad: disponibilidadDe(obj),
    imagenes: imagenesDe(primerCampo(obj, CAMPOS.imagen), base),
    variantes: [],
  };
}

/**
 * Analiza las respuestas capturadas y devuelve los servicios que contienen productos.
 * @param {{url, metodo, estado, cuerpoPedido, encabezados, json}[]} capturas
 */
export function analizarCapturas(capturas, base) {
  const servicios = [];
  for (const c of capturas) {
    if (!(c.estado >= 200 && c.estado < 300)) continue;
    const [mejor] = buscarListas(c.json);
    if (!mejor) continue;
    const muestra = mejor.items.slice(0, 5).map((o) => aProductoApi(o, { base })?.nombre).filter(Boolean);
    servicios.push({
      url: c.url,
      metodo: c.metodo,
      cuerpoPedido: c.cuerpoPedido ?? null,
      encabezados: c.encabezados ?? {},
      ruta: mejor.ruta,
      cantidad: mejor.items.length,
      puntaje: mejor.puntaje,
      muestra,
      json: c.json,
    });
  }
  return servicios.sort((a, b) => b.puntaje - a.puntaje);
}

function buscarClave(objeto, nombres) {
  // Búsqueda en anchura de la primera clave numérica con uno de esos nombres (insensible a mayúsculas).
  const buscados = new Set(nombres.map((n) => n.toLowerCase()));
  const cola = [objeto];
  while (cola.length) {
    const nodo = cola.shift();
    for (const [k, v] of Object.entries(nodo)) {
      if (buscados.has(k.toLowerCase()) && (typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v)))) return { nodo, clave: k };
      if (esObjeto(v)) cola.push(v);
    }
  }
  return null;
}

function avanzar(contenedor, leer, escribir, cantidad) {
  const pagina = leer(PARAM_PAGINA);
  if (pagina) {
    escribir(pagina, Number(pagina.valor) + 1);
    return true;
  }
  const desde = leer(PARAM_DESPLAZAMIENTO);
  if (!desde || !cantidad) return false;
  escribir(desde, Number(desde.valor) + cantidad);
  const hasta = leer(PARAM_HASTA);
  if (hasta) escribir(hasta, Number(hasta.valor) + cantidad);
  return true;
}

/**
 * Pedido de la página siguiente (query o cuerpo JSON), o null si el servicio no pagina.
 * @param {{url, metodo, cuerpoPedido, encabezados}} pedido
 */
export function siguientePedido(pedido, { cantidad }) {
  const url = new URL(pedido.url);
  const enQuery = avanzar(
    url,
    (nombres) => {
      const buscados = new Set(nombres.map((n) => n.toLowerCase()));
      for (const [k, v] of url.searchParams) if (buscados.has(k.toLowerCase()) && /^\d+$/.test(v)) return { clave: k, valor: v };
      return null;
    },
    (p, valor) => url.searchParams.set(p.clave, String(valor)),
    cantidad,
  );
  if (enQuery) return { ...pedido, url: url.href };

  if (!pedido.cuerpoPedido) return null;
  let cuerpo;
  try {
    cuerpo = JSON.parse(pedido.cuerpoPedido);
  } catch {
    return null;
  }
  if (!esObjeto(cuerpo)) return null;
  const enCuerpo = avanzar(
    cuerpo,
    (nombres) => {
      const r = buscarClave(cuerpo, nombres);
      return r ? { ...r, valor: r.nodo[r.clave] } : null;
    },
    (p, valor) => {
      p.nodo[p.clave] = typeof p.valor === 'string' ? String(valor) : valor;
    },
    cantidad,
  );
  return enCuerpo ? { ...pedido, cuerpoPedido: JSON.stringify(cuerpo) } : null;
}
