// Cobertura: causas reales de "sin datos" en la medición de 50 tiendas argentinas (2026-11-06).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { scrapearTienda } from '../src/scraper.js';
import { abrirDb } from '../src/db.js';
import { ordenarSitemaps } from '../src/sitemap.js';
import { normalizarWoo } from '../src/adapters/woocommerce.js';
import { levantarTienda, rutasTiendaGenerica, rutasWoo, rutasLocale, rutasTiendaCategorias, rutasTiendaMagento } from './tienda-falsa.js';

describe('ordenarSitemaps', () => {
  it('CO-01 pone primero los sitemaps de productos y después el resto', () => {
    const s = ['https://t.test/post-sitemap.xml', 'https://t.test/sitemap_0-product.xml', 'https://t.test/page-sitemap.xml', 'https://t.test/productos.xml'];
    expect(ordenarSitemaps(s)).toEqual(['https://t.test/sitemap_0-product.xml', 'https://t.test/productos.xml', 'https://t.test/post-sitemap.xml', 'https://t.test/page-sitemap.xml']);
  });

  it('CO-02 con prefijo de país deja solo los sitemaps de ese país (o globales sin prefijo)', () => {
    const s = ['https://t.test/africa_en/sitemap.xml', 'https://t.test/ar/sitemap.xml', 'https://t.test/al/sitemap.xml', 'https://t.test/sitemap-global.xml'];
    expect(ordenarSitemaps(s, '/ar/')).toEqual(['https://t.test/ar/sitemap.xml', 'https://t.test/sitemap-global.xml']);
  });
});

describe('normalizarWoo', () => {
  it('CO-03 convierte un producto de la Store API (precios en unidades menores)', () => {
    const p = normalizarWoo(
      {
        id: 97260,
        name: 'Ramen &amp; Vegetales 65gr',
        sku: 'AR-65',
        permalink: 'https://super.test/producto/ramen/',
        prices: { price: '125050', currency_code: 'ARS', currency_minor_unit: 2 },
        is_in_stock: true,
        images: [{ src: 'https://super.test/img/ramen.jpg' }],
        categories: [{ name: 'Almacén' }],
        brands: [{ name: 'Arcor' }],
        short_description: '<p>Rico</p>',
      },
      'https://super.test',
    );
    expect(p).toMatchObject({
      url: 'https://super.test/producto/ramen/',
      nombre: 'Ramen & Vegetales 65gr',
      sku: 'AR-65',
      marca: 'Arcor',
      categoria: 'Almacén',
      precio: 1250.5,
      moneda: 'ARS',
      disponibilidad: 'en_stock',
      imagenes: ['https://super.test/img/ramen.jpg'],
      descripcion: 'Rico',
    });
    expect(normalizarWoo({ id: 1, name: '', permalink: 'x' }, 'https://super.test')).toBeNull();
  });
});

describe('orquestador: cobertura', () => {
  let db;
  const tiendas = [];
  beforeEach(() => {
    db = abrirDb(':memory:');
  });
  afterEach(async () => {
    db.cerrar();
    await Promise.all(tiendas.splice(0).map((t) => t.cerrar()));
  });
  const levantar = async (rutas) => {
    const t = await levantarTienda(rutas);
    tiendas.push(t);
    return t;
  };

  it('CO-04 sigue la redirección de la portada al dominio canónico (www → sin www)', async () => {
    const canonica = await levantar(rutasTiendaGenerica());
    const vieja = await levantar({ dinamica: (url) => ({ redireccion: `${canonica.base}${url.pathname}` }) });
    const r = await scrapearTienda(`${vieja.base}/`, { db, demoraMs: 0 });
    expect(r.productos).toBe(3);
    expect(r.tienda).toBe(canonica.base);
    expect(db.listarProductos(canonica.base)).toHaveLength(3);
  });

  it('CO-05 la redirección a otro dominio pasa por validarDestino (la web bloquea redes internas)', async () => {
    const canonica = await levantar(rutasTiendaGenerica());
    const vieja = await levantar({ dinamica: (url) => ({ redireccion: `${canonica.base}${url.pathname}` }) });
    const r = await scrapearTienda(`${vieja.base}/`, {
      db,
      demoraMs: 0,
      validarDestino: async () => {
        throw new Error('Esa dirección apunta a una red interna/privada y no está permitida');
      },
    });
    expect(r.productos).toBe(0);
    expect(db.listarErrores(r.corrida)[0].mensaje).toMatch(/red interna/);
    expect(canonica.pedidos).toHaveLength(0);
  });

  it('CO-06 detecta WooCommerce (Store API), pagina y respeta max', async () => {
    const t = await levantar(rutasWoo(25));
    const r = await scrapearTienda(t.base, { db, demoraMs: 0 });
    expect(r).toMatchObject({ metodo: 'woocommerce', productos: 25, estado: 'ok' });
    // detección (sin page) y luego 3 páginas: la tienda limita per_page a 10
    expect(t.pedidos.filter((p) => p.ruta.includes('/wc/store/v1/products')).map((p) => new URL(p.ruta, 'http://x').searchParams.get('page'))).toEqual([null, '1', '2', '3']);
    const db2 = abrirDb(':memory:');
    try {
      expect((await scrapearTienda(t.base, { db: db2, demoraMs: 0, max: 3 })).productos).toBe(3);
    } finally {
      db2.cerrar();
    }
  });

  it('CO-07 sitio multipaís (/ar/): usa los sitemaps del país, no los de otros', async () => {
    const t = await levantar(rutasLocale());
    const r = await scrapearTienda(`${t.base}/ar/`, { db, demoraMs: 0 });
    expect(r.productos).toBe(2);
    expect(t.pedidos.some((p) => p.ruta.startsWith('/uy/'))).toBe(false);
  });

  it('CO-09 sin sitemap ni productos en la portada: explora las categorías (microdata), sin pedir institucionales', async () => {
    const t = await levantar(rutasTiendaCategorias({ categorias: 3, porCategoria: 4 }));
    const r = await scrapearTienda(t.base, { db, demoraMs: 0 });
    expect(r).toMatchObject({ metodo: 'jsonld', productos: 12, estado: 'ok' });
    const p = db.listarProductos(t.base).find((x) => x.nombre === 'Producto 2-3');
    expect(p).toMatchObject({ precio: 1102, moneda: 'ARS' });
    for (const ruta of ['/contacto', '/blog', '/carrito', '/mi-cuenta']) expect(t.pedidos.some((x) => x.ruta === ruta)).toBe(false);
  });

  it('CO-10 con max, deja de explorar categorías cuando ya tiene candidatas suficientes', async () => {
    const t = await levantar(rutasTiendaCategorias({ categorias: 10, porCategoria: 4 }));
    const r = await scrapearTienda(t.base, { db, demoraMs: 0, max: 5 });
    expect(r.productos).toBe(5);
    expect(t.pedidos.filter((x) => /^\/\d+-categoria-\d+$/.test(x.ruta)).length).toBe(2);
  });

  it('CO-12 una "ficha" sin productos que enlaza fichas se trata como listado (falso positivo del patrón)', async () => {
    const t = await levantar(rutasTiendaCategorias({ categorias: 2, porCategoria: 3, categoriaConNumero: true }));
    const r = await scrapearTienda(t.base, { db, demoraMs: 0 });
    expect(r.productos).toBe(6);
    expect(r.estado).toBe('ok'); // un listado no es un error de la corrida
    expect(db.listarProductos(t.base).map((p) => p.nombre)).toContain('Producto 2-3');
  });

  it('CO-13 corta la corrida tras 15 páginas seguidas sin productos (no recorre miles)', async () => {
    const rutas = {
      dinamica(url) {
        if (url.pathname === '/') return { cuerpo: Array.from({ length: 200 }, (_, i) => `<a href="/p/vacia-${i}">x</a>`).join('') };
        if (url.pathname.startsWith('/p/')) return { cuerpo: '<html><body>sin datos</body></html>' };
        return null;
      },
    };
    const t = await levantar(rutas);
    const r = await scrapearTienda(`${t.base}/`, { db, demoraMs: 0, cascada: false });
    expect(r.productos).toBe(0);
    expect(t.pedidos.filter((p) => p.ruta.startsWith('/p/') && !p.ruta.includes('format=json')).length).toBe(15);
    // la sonda Endeca (?format=json) se hace una sola vez: al fallar, no se repite en cada ficha
    expect(t.pedidos.filter((p) => p.ruta.includes('format=json')).length).toBe(1);
    expect(db.listarErrores(r.corrida).at(-1).mensaje).toMatch(/15 páginas seguidas/);
  });

  it('CO-14 la portada destaca pocas fichas: igual explora las categorías para completar el catálogo', async () => {
    const t = await levantar(rutasTiendaCategorias({ categorias: 3, porCategoria: 4, fichaEnPortada: true }));
    const r = await scrapearTienda(t.base, { db, demoraMs: 0 });
    expect(r.productos).toBe(12); // la destacada se cuenta una sola vez
  });

  it('CO-15 reconoce fichas por la clase del enlace (Magento product-item-link) aunque la URL no tenga número', async () => {
    const t = await levantar(rutasTiendaMagento());
    const r = await scrapearTienda(t.base, { db, demoraMs: 0 });
    expect(r.productos).toBe(3);
  });

  it('CO-16 cascada: si sin navegador no hay productos, reintenta con Chromium; Chromium respeta robots.txt', async () => {
    const t = await levantar(rutasTiendaMagento({ enlacesPorJs: true }));
    const sinCascada = await scrapearTienda(t.base, { db, demoraMs: 0 });
    expect(sinCascada.productos).toBe(0);
    const r = await scrapearTienda(t.base, { db, demoraMs: 0, cascada: true });
    expect(r).toMatchObject({ productos: 3, metodo: 'navegador' });
    expect(t.pedidos.some((p) => p.ruta === '/api/oculta')).toBe(false);
  }, 60_000);

  it('CO-11 un fallo de conexión registra su causa (código TLS/DNS), no solo "fetch failed"', async () => {
    const fetchRoto = async () => {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('unsupported protocol'), { code: 'ERR_SSL_UNSUPPORTED_PROTOCOL' }) });
    };
    const r = await scrapearTienda('https://vieja.test/', { db, demoraMs: 0, fetch: fetchRoto });
    expect(r.estado).toBe('fallida');
    expect(db.listarErrores(r.corrida)[0].mensaje).toBe('No se pudo conectar (ERR_SSL_UNSUPPORTED_PROTOCOL)');
  });

  it('CO-08 deja de leer sitemaps cuando ya tiene candidatas suficientes para max', async () => {
    const t = await levantar(rutasLocale({ paises: 0, sitemapsProducto: 30 }));
    const r = await scrapearTienda(`${t.base}/ar/`, { db, demoraMs: 0, max: 2 });
    expect(r.productos).toBe(2);
    expect(t.pedidos.filter((p) => p.ruta.includes('productos-')).length).toBeLessThanOrEqual(2);
  });
});
