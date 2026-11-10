// Adaptador La Coope en Casa (Cooperativa Obrera): la tienda es una SPA Angular sin fichas en el HTML ni
// sitemap de productos; el catálogo sale de su API pública api.lacoopeencasa.coop, sin navegador:
//   GET  /api/categorias/arbol      → categorías raíz (Almacén, Frescos, Bebidas…)
//   POST /api/articulos/pagina      → 32 artículos por página de una categoría (pagina desde 0)
// El listado no trae imágenes (solo la ficha, un pedido por producto): se omiten.

import { parsearRobots } from '../robots.js';
import { esperar as esperarReal, texto, verificarBloqueo } from '../util.js';

export const API_COOPE = 'https://api.lacoopeencasa.coop';
const AGENTE = 'StorScrap/0.1 (catalog scraper; respects robots.txt)';
const RUTA_ARBOL = '/api/categorias/arbol';
const RUTA_PAGINA = '/api/articulos/pagina';
const TOPE_PAGINAS = 500;

/** ¿La URL es del sitio de La Coope en Casa? */
export function esLaCoope(url) {
  try {
    return /^(www\.)?lacoopeencasa\.coop$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Replica el pipe urlAmigable del sitio: minúsculas, espacios y "/" → "-", sin tildes, "+" → "mas". */
export function slugCoope(nombre) {
  return String(nombre)
    .replace('/', '-')
    .toLowerCase()
    .trim()
    .split(' ')
    .join('-')
    .replace(/[áéíóú]/g, (c) => ({ á: 'a', é: 'e', í: 'i', ó: 'o', ú: 'u' })[c])
    .replace(/\+/g, 'mas')
    .replace(/\//g, '-')
    .replace(/-{2,}/g, '-');
}

function numero(valor) {
  if (valor == null || valor === '') return null;
  const n = Number(valor);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function normalizarCoope(a, sitio) {
  const codigo = texto(a?.cod_interno);
  const nombre = texto(a?.descripcion);
  if (!codigo || !nombre) return null;
  const stock = numero(a.stock);
  const categoria = [a.categoria_inicial_desc, a.categoria_secundaria_desc, a.categoria_terciaria_desc].map(texto).filter(Boolean);
  return {
    url: new URL(`/producto/${slugCoope(nombre)}/${encodeURIComponent(codigo)}`, sitio).href,
    nombre,
    sku: codigo,
    marca: texto(a.marca_desc),
    descripcion: null,
    categoria: categoria.length ? [...new Set(categoria)].join(' > ') : texto(a.categoria_desc),
    precio: numero(a.precio),
    moneda: 'ARS',
    disponibilidad: stock == null ? 'desconocido' : stock > 0 ? 'en_stock' : 'agotado',
    imagenes: [],
    variantes: [],
  };
}

const cuerpoPagina = (idCategoria, pagina) => ({
  id_busqueda: String(idCategoria),
  pagina,
  filtros: {
    preciomenor: -1,
    preciomayor: -1,
    marca: [],
    categoria: [],
    tipo_seleccion: 'categoria',
    filtros_gramaje: [],
    filtros_descuento: [],
    cant_articulos: 0,
    ofertas: false,
    modificado: false,
    primer_filtro: '',
  },
});

/** Descarga el catálogo recorriendo las categorías raíz. Devuelve la cantidad de productos entregados. */
export async function descargarCoope(sitio, opciones = {}) {
  const { apiBase = API_COOPE, fetch: fetchFn = fetch, esperar = esperarReal, demoraMs = 1000, max = Infinity, log = () => {}, alPagina, alProducto, senal } = opciones;
  const headers = { 'user-agent': AGENTE, accept: 'application/json' };
  const pedir = async (ruta, init = {}) => {
    const url = new URL(ruta, apiBase).href;
    const r = await fetchFn(url, { ...init, headers: { ...headers, ...init.headers }, signal: senal ? AbortSignal.any([senal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000) });
    verificarBloqueo(url, r.url, r.status);
    if (!r.ok) throw new Error(`La Coope ${url}: HTTP ${r.status}`);
    const datos = JSON.parse(await r.text());
    if (datos?.estado !== 1) throw new Error(`La Coope ${url}: ${datos?.mensaje ?? 'respuesta sin estado'}`);
    return datos.datos;
  };

  let robots = parsearRobots(null, AGENTE);
  try {
    const r = await fetchFn(new URL('/robots.txt', apiBase).href, { headers, signal: AbortSignal.timeout(15_000) });
    if (r.ok) robots = parsearRobots(await r.text(), AGENTE);
  } catch {
    // sin robots.txt: se permite todo
  }
  if (!robots.permitido(RUTA_ARBOL) || !robots.permitido(RUTA_PAGINA)) throw new Error(`robots.txt de ${apiBase} prohíbe su API de catálogo`);
  const demora = Math.max(demoraMs, (robots.crawlDelay ?? 0) * 1000);

  const raices = (await pedir(RUTA_ARBOL)) ?? [];
  const vistos = new Set();
  let pedidos = 0;
  for (const raiz of raices) {
    if (raiz?.id_categoria == null) continue;
    log(`  categoría ${raiz.descripcion ?? raiz.id_categoria}`);
    let recibidos = 0;
    let firmaAnterior = null;
    for (let pagina = 0; pagina < TOPE_PAGINAS; pagina++) {
      if (senal?.aborted) return vistos.size;
      if (pedidos++ > 0 && demora > 0) await esperar(demora);
      const datos = await pedir(RUTA_PAGINA, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpoPagina(raiz.id_categoria, pagina)) });
      const lote = Array.isArray(datos?.articulos) ? datos.articulos : [];
      // Una página idéntica a la anterior: la API ignora la paginación; se corta en vez de repetir hasta el tope.
      const firma = lote.map((a) => a?.cod_interno).join(',');
      if (!lote.length || firma === firmaAnterior) break;
      firmaAnterior = firma;
      recibidos += lote.length;
      let nuevos = 0;
      for (const crudo of lote) {
        const p = normalizarCoope(crudo, sitio);
        if (!p || vistos.has(p.sku)) continue;
        vistos.add(p.sku);
        nuevos++;
        alProducto?.(p);
        if (vistos.size >= max) return vistos.size;
      }
      alPagina?.(pagina + 1, nuevos);
      const total = Number(datos?.cantidad_articulos);
      // Los artículos ya vistos en otra raíz no cortan la categoría: solo el total informado o una página vacía.
      if (Number.isFinite(total) && total > 0 && recibidos >= total) break;
    }
  }
  return vistos.size;
}
