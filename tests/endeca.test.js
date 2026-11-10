// Oracle Commerce / Endeca (Coto): la ficha es una SPA; los datos vienen en <url>?format=json.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { extraerEndeca, urlFormatoJson } from '../src/endeca.js';
import { scrapearTienda } from '../src/scraper.js';
import { abrirDb } from '../src/db.js';
import { levantarTienda, registroEndeca } from './tienda-falsa.js';

// Recorte fiel de la respuesta real de Coto (2026-11-06).
const FICHA = {
  '@type': 'ContentSlotMain',
  contents: [
    {
      '@type': 'PageSlot',
      Main: [
        {
          '@type': 'Product_Detail',
          record: {
            '@class': 'com.endeca.infront.cartridge.model.Record',
            attributes: {
              'product.displayName': ['Pijama Hombre Largo Estampado Gris/Crudo Talle Xl'],
              'product.brand': ['TOP DESIGN'],
              'product.category': ['Pijamas'],
              'product.eanPrincipal': ['2800005765137'],
              'product.repositoryId': ['prod00576513'],
              'product.largeImage.url': ['https://static.cotodigital3.com.ar/sitios/fotos/large/00576500/00576513.jpg'],
              'product.mediumImage.url': ['https://static.cotodigital3.com.ar/sitios/fotos/medium/00576500/00576513.jpg'],
              'sku.activePrice': ['14999.000000'],
              'sku.quantity': ['0'],
              'sku.repositoryId': ['sku00576513'],
              'record.type': ['Producto', 'SKU'],
            },
          },
        },
      ],
    },
  ],
};

describe('extraerEndeca', () => {
  it('EN-01 normaliza el registro de una ficha', () => {
    const [p] = extraerEndeca(FICHA, 'https://www.coto.com.ar/productos/pijama/_/R-00576513-00576513-200');
    expect(p).toEqual({
      url: 'https://www.coto.com.ar/productos/pijama/_/R-00576513-00576513-200',
      nombre: 'Pijama Hombre Largo Estampado Gris/Crudo Talle Xl',
      sku: '2800005765137',
      marca: 'TOP DESIGN',
      descripcion: null,
      categoria: 'Pijamas',
      precio: 14999,
      moneda: null,
      disponibilidad: 'agotado',
      imagenes: ['https://static.cotodigital3.com.ar/sitios/fotos/large/00576500/00576513.jpg'],
      variantes: [],
    });
  });

  it('EN-02 listados: varios registros con detailsAction usan la URL de cada producto', () => {
    const listado = { contents: [{ Main: [{ records: [registroEndeca(1, 100), registroEndeca(2, 200)] }] }] };
    const ps = extraerEndeca(listado, 'https://t.test/sitios/cdigi/browse');
    expect(ps.map((p) => [p.nombre, p.precio, p.url])).toEqual([
      ['Prod 1', 100, 'https://t.test/sitios/cdigi/productos/prod-1/_/R-1'],
      ['Prod 2', 200, 'https://t.test/sitios/cdigi/productos/prod-2/_/R-2'],
    ]);
  });

  it('EN-03 JSON que no es Endeca, o registro sin nombre → []', () => {
    expect(extraerEndeca({ data: [{ name: 'x' }] }, 'https://t.test/')).toEqual([]);
    expect(extraerEndeca({ record: { '@class': 'com.endeca.infront.cartridge.model.Record', attributes: {} } }, 'https://t.test/')).toEqual([]);
    expect(extraerEndeca(null, 'https://t.test/')).toEqual([]);
  });

  it('EN-04 urlFormatoJson agrega format=json respetando la query existente', () => {
    expect(urlFormatoJson('https://t.test/a/_/R-1')).toBe('https://t.test/a/_/R-1?format=json');
    expect(urlFormatoJson('https://t.test/a?x=1')).toBe('https://t.test/a?x=1&format=json');
  });
});

describe('Coto: tres dominios y ficha SPA', () => {
  let db;
  const tiendas = [];
  beforeEach(() => {
    db = abrirDb(':memory:');
  });
  afterEach(async () => {
    db.cerrar();
    await Promise.all(tiendas.splice(0).map((t) => t.cerrar()));
  });

  /**
   * vieja (cotodigital3): robots declara el sitemap de "sitemaps"; la portada redirige a "final".
   * sitemaps (cotodigital): sirve el sitemap; sus fichas redirigen a "final".
   * final (coto.com.ar): HTML sin datos; ?format=json con el registro Endeca.
   */
  async function montar({ robotsFinal = 'User-agent: *\nDisallow: /myaccount/\n' } = {}) {
    const final = await levantarTienda({
      dinamica(url) {
        if (url.pathname === '/robots.txt') return { tipo: 'text/plain', cuerpo: robotsFinal };
        // Como el Coto real: el JSON vive en /sitios/cdigi/productos/…?format=json; sin format, esa ruta
        // redirige a /productos/… (SPA), y /productos/…?format=json da 404.
        const interna = /^\/sitios\/cdigi\/productos\/prod-(\d+)\/_\/R-(\d+)$/.exec(url.pathname);
        if (interna && url.searchParams.get('format') === 'json') {
          return { tipo: 'application/json', cuerpo: JSON.stringify({ contents: [{ Main: [{ record: registroEndeca(Number(interna[1]), Number(interna[1]) * 10) }] }] }) };
        }
        if (interna) return { redireccion: url.pathname.replace('/sitios/cdigi', '') };
        const m = /^\/productos\/prod-(\d+)\/_\/R-(\d+)$/.exec(url.pathname);
        if (m && url.searchParams.get('format') === 'json') return { estado: 404, cuerpo: 'Not Found' };
        if (m || url.pathname === '/') return { cuerpo: '<!doctype html><html><head><title>Coto</title></head><body><div id="app"></div></body></html>' };
        return null;
      },
    });
    const sitemaps = await levantarTienda({
      dinamica(url) {
        if (url.pathname === '/sitios/cdigi/sitemap.xml') return { tipo: 'application/xml', cuerpo: '<sitemapindex><sitemap><loc>{BASE}/sitios/cdigi/productos.xml</loc></sitemap></sitemapindex>' };
        if (url.pathname === '/sitios/cdigi/productos.xml') {
          return { tipo: 'application/xml', cuerpo: `<urlset>${[1, 2, 3].map((i) => `<url><loc>{BASE}/sitios/cdigi/productos/prod-${i}/_/R-${i}</loc></url>`).join('')}</urlset>` };
        }
        // cotodigital.com.ar → coto.com.ar, misma ruta y misma query
        if (url.pathname.startsWith('/sitios/cdigi/productos/')) return { redireccion: `${final.base}${url.pathname}${url.search}` };
        return null;
      },
    });
    const vieja = await levantarTienda({
      dinamica(url) {
        if (url.pathname === '/robots.txt') return { tipo: 'text/plain', cuerpo: `User-agent: *\nDisallow:\nSitemap: ${sitemaps.base}/sitios/cdigi/sitemap.xml\n` };
        return { redireccion: `${final.base}/` };
      },
    });
    tiendas.push(final, sitemaps, vieja);
    return { final, sitemaps, vieja };
  }

  it('IN-E1 usa el sitemap que declara el dominio pedido y extrae cada ficha por ?format=json', async () => {
    const { final, vieja } = await montar();
    const r = await scrapearTienda(`${vieja.base}/`, { db, demoraMs: 0, cascada: false });
    expect(r).toMatchObject({ tienda: final.base, productos: 3, estado: 'ok' });
    expect(db.listarProductos(final.base).map((p) => [p.nombre, p.precio]).sort()).toEqual([
      ['Prod 1', 10],
      ['Prod 2', 20],
      ['Prod 3', 30],
    ]);
    expect(final.pedidos.filter((p) => p.ruta.startsWith('/sitios/cdigi/') && p.ruta.includes('format=json'))).toHaveLength(3);
    // se guarda la URL pública de la ficha (después de redirecciones)
    expect(db.listarProductos(final.base).map((p) => p.url)).toContain(`${final.base}/productos/prod-1/_/R-1`);
  });

  it('IN-E2 respeta robots.txt del dominio final para las fichas', async () => {
    const { vieja } = await montar({ robotsFinal: 'User-agent: *\nDisallow: /productos/\n' });
    const r = await scrapearTienda(`${vieja.base}/`, { db, demoraMs: 0, cascada: false });
    expect(r.productos).toBe(0);
  });

  it('IN-E3 en la web, un dominio de sitemap rechazado por validarDestino no se usa', async () => {
    const { vieja, sitemaps } = await montar();
    const r = await scrapearTienda(`${vieja.base}/`, {
      db,
      demoraMs: 0,
      cascada: false,
      validarDestino: async (u) => {
        if (new URL(u).origin === sitemaps.base) throw new Error('Esa dirección apunta a una red interna/privada y no está permitida');
      },
    });
    expect(r.productos).toBe(0);
    expect(sitemaps.pedidos).toHaveLength(0);
  });
});
