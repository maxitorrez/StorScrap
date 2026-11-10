// Adaptador VTEX: catálogo público /api/catalog_system/pub/products/search.
import { describe, it, expect, afterEach } from 'vitest';
import { normalizarVtex, esVtex, descargarVtex } from '../src/adapters/vtex.js';
import { scrapearTienda } from '../src/scraper.js';
import { abrirDb } from '../src/db.js';
import { levantarTienda, rutasVtex } from './tienda-falsa.js';

const BASE = 'https://super.test';

const crudo = {
  productId: '123',
  productName: 'Leche Entera 1 L',
  brand: 'La Serenísima',
  productReference: 'LS-1L',
  link: 'https://super.test/leche-entera-1-l/p',
  categories: ['/Lácteos/Leches/', '/Lácteos/'],
  description: '<p>Leche</p>',
  items: [
    {
      itemId: '9001',
      name: 'Leche Entera 1 L',
      images: [{ imageUrl: 'https://super.vteximg.com.br/arquivos/ids/1/leche.jpg' }],
      sellers: [{ sellerDefault: true, commertialOffer: { Price: 1250.5, ListPrice: 1400, AvailableQuantity: 10, IsAvailable: true } }],
    },
    {
      itemId: '9002',
      name: 'Leche Entera 1 L x6',
      images: [],
      sellers: [{ sellerDefault: true, commertialOffer: { Price: 7000, AvailableQuantity: 0, IsAvailable: false } }],
    },
  ],
};

describe('normalizarVtex', () => {
  it('VT-01 convierte el producto VTEX al formato común (precio mínimo disponible, variantes, categoría)', () => {
    const p = normalizarVtex(crudo, BASE);
    expect(p).toMatchObject({
      url: 'https://super.test/leche-entera-1-l/p',
      nombre: 'Leche Entera 1 L',
      sku: 'LS-1L',
      marca: 'La Serenísima',
      categoria: 'Lácteos > Leches',
      precio: 1250.5,
      disponibilidad: 'en_stock',
      imagenes: ['https://super.vteximg.com.br/arquivos/ids/1/leche.jpg'],
      descripcion: 'Leche',
    });
    expect(p.variantes).toEqual([
      { sku: '9001', nombre: 'Leche Entera 1 L', precio: 1250.5, disponibilidad: 'en_stock' },
      { sku: '9002', nombre: 'Leche Entera 1 L x6', precio: 7000, disponibilidad: 'agotado' },
    ]);
  });

  it('VT-02 producto sin nombre o sin enlace → null; precio 0 en VTEX = sin precio', () => {
    expect(normalizarVtex({ productId: '1', items: [] }, BASE)).toBeNull();
    const p = normalizarVtex({ productId: '5', productName: 'X', linkText: 'x', items: [{ itemId: '1', sellers: [{ commertialOffer: { Price: 0, AvailableQuantity: 0 } }] }] }, BASE);
    expect(p.url).toBe('https://super.test/x/p');
    expect(p.precio).toBeNull();
    expect(p.disponibilidad).toBe('agotado');
  });
});

describe('tienda VTEX (HTTP local)', () => {
  let tienda;
  let db;
  afterEach(async () => {
    db?.cerrar();
    db = null;
    await tienda?.cerrar();
    tienda = null;
  });

  it('VT-03 detecta VTEX y no confunde una tienda que no lo es', async () => {
    tienda = await levantarTienda(rutasVtex(3));
    expect(await esVtex(tienda.base)).toBe(true);
    const otra = await levantarTienda({ '/': { cuerpo: '<html></html>' } });
    try {
      expect(await esVtex(otra.base)).toBe(false);
    } finally {
      await otra.cerrar();
    }
  });

  it('VT-04 pagina de a 50 con _from/_to hasta agotar el catálogo y respeta max', async () => {
    tienda = await levantarTienda(rutasVtex(120));
    const vistos = [];
    const n = await descargarVtex(tienda.base, { demoraMs: 0, alProducto: (p) => vistos.push(p) });
    expect(n).toBe(120);
    expect(new Set(vistos.map((p) => p.url)).size).toBe(120);
    const rangos = tienda.pedidos.filter((p) => p.ruta.includes('/products/search')).map((p) => new URL(p.ruta, 'http://x').searchParams.get('_from'));
    expect(rangos).toEqual(['0', '50', '100']);
    const pocos = [];
    await descargarVtex(tienda.base, { demoraMs: 0, max: 7, alProducto: (p) => pocos.push(p) });
    expect(pocos).toHaveLength(7);
  });

  it('VT-05 pasado el tope de 2500 resultados de VTEX recorre por categorías', async () => {
    tienda = await levantarTienda(rutasVtex(60, { tope: 50, categorias: 3 }));
    const vistos = [];
    await descargarVtex(tienda.base, { demoraMs: 0, alProducto: (p) => vistos.push(p) });
    expect(new Set(vistos.map((p) => p.url)).size).toBe(60);
    expect(tienda.pedidos.some((p) => p.ruta.includes('/category/tree/'))).toBe(true);
  });

  it('VT-06 auto elige vtex en el orquestador y guarda en SQLite', async () => {
    tienda = await levantarTienda(rutasVtex(5));
    db = abrirDb(':memory:');
    const r = await scrapearTienda(tienda.base, { db, demoraMs: 0 });
    expect(r).toMatchObject({ metodo: 'vtex', productos: 5, estado: 'ok' });
    expect(db.listarProductos(tienda.base)[0].precio).toBeGreaterThan(0);
  });

  it('VT-07 si robots.txt prohíbe /api/ no usa VTEX', async () => {
    tienda = await levantarTienda(rutasVtex(5, { robots: 'User-agent: *\nDisallow: /api/\n' }));
    db = abrirDb(':memory:');
    const r = await scrapearTienda(tienda.base, { db, demoraMs: 0 });
    expect(r.metodo).not.toBe('vtex');
    expect(tienda.pedidos.some((p) => p.ruta.includes('/products/search?_from=0&_to=49'))).toBe(false);
  });
});
