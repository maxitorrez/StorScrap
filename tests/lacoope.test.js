// Adaptador La Coope en Casa: API pública api.lacoopeencasa.coop (árbol de categorías + listado paginado por POST).
import { describe, it, expect, afterEach } from 'vitest';
import { normalizarCoope, slugCoope, esLaCoope, descargarCoope } from '../src/adapters/lacoope.js';
import { scrapearTienda } from '../src/scraper.js';
import { abrirDb } from '../src/db.js';
import { ErrorBloqueo } from '../src/util.js';
import { levantarTienda } from './tienda-falsa.js';

const SITIO = 'https://www.lacoopeencasa.coop';

// Forma real de un artículo de POST /api/articulos/pagina (muestra del 2026-11-06, campos relevantes).
const crudo = {
  cod_interno: '208826',
  descripcion: 'kinder huevo rosa 20grs',
  precio: '2750.00',
  precio_anterior: '2750.00',
  marca_desc: 'KINDER',
  categoria_inicial_desc: 'Almacén',
  categoria_secundaria_desc: 'Golosinas y Chocolates',
  categoria_terciaria_desc: 'Chocolates',
  categoria_desc: 'Chocolates',
  stock: '38.000',
  imagenes: '',
};

describe('normalizarCoope', () => {
  it('LC-01 convierte el artículo al formato común (URL de ficha, ARS, categoría completa, stock)', () => {
    expect(normalizarCoope(crudo, SITIO)).toEqual({
      url: 'https://www.lacoopeencasa.coop/producto/kinder-huevo-rosa-20grs/208826',
      nombre: 'kinder huevo rosa 20grs',
      sku: '208826',
      marca: 'KINDER',
      descripcion: null,
      categoria: 'Almacén > Golosinas y Chocolates > Chocolates',
      precio: 2750,
      moneda: 'ARS',
      disponibilidad: 'en_stock',
      imagenes: [],
      variantes: [],
    });
  });

  it('LC-02 stock 0 → agotado; precio inválido → null; sin código o sin nombre → null', () => {
    expect(normalizarCoope({ ...crudo, stock: '0.000' }, SITIO).disponibilidad).toBe('agotado');
    expect(normalizarCoope({ ...crudo, stock: undefined }, SITIO).disponibilidad).toBe('desconocido');
    expect(normalizarCoope({ ...crudo, precio: 'x' }, SITIO).precio).toBeNull();
    expect(normalizarCoope({ ...crudo, precio: '-5' }, SITIO).precio).toBeNull();
    expect(normalizarCoope({ ...crudo, cod_interno: '' }, SITIO)).toBeNull();
    expect(normalizarCoope({ ...crudo, descripcion: '  ' }, SITIO)).toBeNull();
    expect(normalizarCoope(null, SITIO)).toBeNull();
  });

  it('LC-03 el slug replica el pipe urlAmigable del sitio (acentos, "+" → "mas", "/" → "-")', () => {
    expect(slugCoope('Café Molido +Sabor 1/2 kg')).toBe('cafe-molido-massabor-1-2-kg');
    expect(slugCoope('ACEITE  GIRASOL')).toBe('aceite-girasol');
    expect(slugCoope('Té Ñandú')).toBe('te-ñandu');
  });
});

describe('esLaCoope', () => {
  it('LC-04 reconoce el sitio (con y sin www) y nada más', () => {
    expect(esLaCoope('https://www.lacoopeencasa.coop/')).toBe(true);
    expect(esLaCoope('https://lacoopeencasa.coop/listado/categoria/almacen/2')).toBe(true);
    expect(esLaCoope('https://lacoopeencasa.coop.ejemplo.com/')).toBe(false);
    expect(esLaCoope('https://www.otra.coop/')).toBe(false);
    expect(esLaCoope('no es url')).toBe(false);
  });
});

/** API falsa: árbol con 2 raíces; la raíz 2 tiene 70 artículos (3 páginas de 32), la 3 repite 5 y suma 10. */
function rutasApiCoope({ robots = 'User-agent: *\nDisallow:\n', estadoPagina = 200, estadoApi = 1 } = {}) {
  const art = (n, raiz) => ({ ...crudo, cod_interno: String(n), descripcion: `Producto ${n}`, categoria_inicial_desc: `Raíz ${raiz}` });
  const catalogo = {
    2: Array.from({ length: 70 }, (_, i) => art(i + 1, 2)),
    3: [...Array.from({ length: 5 }, (_, i) => art(i + 1, 3)), ...Array.from({ length: 10 }, (_, i) => art(100 + i, 3))],
  };
  return {
    '/robots.txt': { tipo: 'text/plain', cuerpo: robots },
    '/api/categorias/arbol': {
      tipo: 'application/json',
      cuerpo: JSON.stringify({ estado: 1, mensaje: 'Solicitud aceptada', datos: [{ id_categoria: 2, descripcion: 'Almacén' }, { id_categoria: 3, descripcion: 'Frescos' }] }),
    },
    dinamica: (url, { method, cuerpoJson }) => {
      if (url.pathname !== '/api/articulos/pagina') return null;
      if (method !== 'POST' || !cuerpoJson) return { estado: 405, cuerpo: 'solo POST' };
      if (estadoPagina !== 200) return { estado: estadoPagina, cuerpo: 'no' };
      if (estadoApi !== 1) return { tipo: 'application/json', cuerpo: JSON.stringify({ estado: estadoApi, mensaje: 'La categoría no está vinculada' }) };
      const todos = catalogo[cuerpoJson.id_busqueda] ?? [];
      const articulos = todos.slice(cuerpoJson.pagina * 32, cuerpoJson.pagina * 32 + 32);
      return { tipo: 'application/json', cuerpo: JSON.stringify({ estado: 1, mensaje: 'Solicitud aceptada', datos: { cantidad_articulos: todos.length, articulos } }) };
    },
  };
}

describe('API La Coope (HTTP local)', () => {
  let api;
  let db;
  afterEach(async () => {
    db?.cerrar();
    db = null;
    await api?.cerrar();
    api = null;
  });

  it('LC-05 recorre cada categoría raíz paginando desde 0 y no repite artículos', async () => {
    api = await levantarTienda(rutasApiCoope());
    const vistos = [];
    const n = await descargarCoope(SITIO, { apiBase: api.base, demoraMs: 0, alProducto: (p) => vistos.push(p) });
    expect(n).toBe(80);
    expect(new Set(vistos.map((p) => p.sku)).size).toBe(80);
    const cuerpos = api.pedidos.filter((p) => p.ruta === '/api/articulos/pagina').map((p) => JSON.parse(p.cuerpo));
    expect(cuerpos.map((c) => `${c.id_busqueda}:${c.pagina}`)).toEqual(['2:0', '2:1', '2:2', '3:0']);
    expect(cuerpos[0].filtros.tipo_seleccion).toBe('categoria');
    expect(api.pedidos.every((p) => /StorScrap/.test(p.agente ?? ''))).toBe(true);
  });

  it('LC-06 respeta max', async () => {
    api = await levantarTienda(rutasApiCoope());
    const vistos = [];
    expect(await descargarCoope(SITIO, { apiBase: api.base, demoraMs: 0, max: 40, alProducto: (p) => vistos.push(p) })).toBe(40);
    expect(vistos).toHaveLength(40);
    expect(api.pedidos.filter((p) => p.ruta === '/api/articulos/pagina')).toHaveLength(2);
  });

  it('LC-07 403/429 del servicio → ErrorBloqueo; estado de la API distinto de 1 → error con su mensaje', async () => {
    api = await levantarTienda(rutasApiCoope({ estadoPagina: 429 }));
    await expect(descargarCoope(SITIO, { apiBase: api.base, demoraMs: 0 })).rejects.toBeInstanceOf(ErrorBloqueo);
    await api.cerrar();
    api = await levantarTienda(rutasApiCoope({ estadoApi: 3 }));
    await expect(descargarCoope(SITIO, { apiBase: api.base, demoraMs: 0 })).rejects.toThrow(/no está vinculada/);
  });

  it('LC-08 si robots.txt del dominio de la API prohíbe /api/ no pide el catálogo', async () => {
    api = await levantarTienda(rutasApiCoope({ robots: 'User-agent: *\nDisallow: /api/\n' }));
    await expect(descargarCoope(SITIO, { apiBase: api.base, demoraMs: 0 })).rejects.toThrow(/robots\.txt/);
    expect(api.pedidos.some((p) => p.ruta.startsWith('/api/'))).toBe(false);
  });

  it('LC-10 si la API ignora "pagina" (devuelve siempre lo mismo) corta en vez de pedir hasta el tope', async () => {
    const rutas = rutasApiCoope();
    rutas.dinamica = (url) =>
      url.pathname === '/api/articulos/pagina'
        ? { tipo: 'application/json', cuerpo: JSON.stringify({ estado: 1, datos: { cantidad_articulos: 5000, articulos: [{ ...crudo, cod_interno: '1' }] } }) }
        : null;
    api = await levantarTienda(rutas);
    expect(await descargarCoope(SITIO, { apiBase: api.base, demoraMs: 0 })).toBe(1);
    expect(api.pedidos.filter((p) => p.ruta === '/api/articulos/pagina')).toHaveLength(4); // 2 por raíz
  });

  it('LC-09 el orquestador con --metodo lacoope guarda los productos en SQLite', async () => {
    api = await levantarTienda(rutasApiCoope());
    const sitio = await levantarTienda({ '/': { cuerpo: '<html></html>' }, '/robots.txt': { tipo: 'text/plain', cuerpo: 'User-agent: *\nDisallow:\n' } });
    try {
      db = abrirDb(':memory:');
      const r = await scrapearTienda(sitio.base, { db, demoraMs: 0, metodo: 'lacoope', lacoope: { apiBase: api.base }, max: 10 });
      expect(r).toMatchObject({ metodo: 'lacoope', productos: 10, estado: 'ok' });
      const guardados = db.listarProductos(sitio.base);
      expect(guardados[0]).toMatchObject({ moneda: 'ARS' });
      expect(guardados[0].url).toMatch(/\/producto\/producto-\d+\/\d+$/);
    } finally {
      await sitio.cerrar();
    }
  });
});
