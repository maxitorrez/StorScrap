import { describe, it, expect } from 'vitest';
import { normalizarShopify, descargarShopify } from '../src/adapters/shopify.js';

const BASE = 'https://shop.test';

const productoShopify = (id, extra = {}) => ({
  id,
  title: `Producto ${id}`,
  handle: `producto-${id}`,
  body_html: '<p>Descripción <b>linda</b></p>',
  vendor: 'Acme',
  product_type: 'Remeras',
  images: [{ src: 'https://cdn.shopify.test/a.jpg' }],
  variants: [
    { sku: `S-${id}-1`, title: 'Chico', price: '10.00', available: true },
    { sku: `S-${id}-2`, title: 'Grande', price: '12.50', available: false },
  ],
  ...extra,
});

describe('normalizarShopify', () => {
  it('SH-01 convierte un producto al formato común', () => {
    expect(normalizarShopify(productoShopify(1), BASE)).toEqual({
      url: 'https://shop.test/products/producto-1',
      nombre: 'Producto 1',
      sku: 'S-1-1',
      marca: 'Acme',
      descripcion: 'Descripción linda',
      categoria: 'Remeras',
      precio: 10,
      moneda: null,
      disponibilidad: 'en_stock',
      imagenes: ['https://cdn.shopify.test/a.jpg'],
      variantes: [
        { sku: 'S-1-1', nombre: 'Chico', precio: 10, disponibilidad: 'en_stock' },
        { sku: 'S-1-2', nombre: 'Grande', precio: 12.5, disponibilidad: 'agotado' },
      ],
    });
  });

  it('SH-02 todas las variantes agotadas → agotado; sin variantes → desconocido', () => {
    const agotado = productoShopify(2, { variants: [{ sku: 'x', title: 'U', price: '5', available: false }] });
    expect(normalizarShopify(agotado, BASE).disponibilidad).toBe('agotado');
    const sinVariantes = productoShopify(3, { variants: [] });
    const p = normalizarShopify(sinVariantes, BASE);
    expect(p.disponibilidad).toBe('desconocido');
    expect(p.precio).toBeNull();
    expect(p.sku).toBeNull();
  });

  it('SH-03 el precio del producto es el mínimo entre variantes', () => {
    const p = normalizarShopify(
      productoShopify(4, { variants: [{ price: '30', available: true }, { price: '20', available: true }] }),
      BASE,
    );
    expect(p.precio).toBe(20);
  });
});

describe('descargarShopify', () => {
  const crearFetch = (paginas) => {
    const llamadas = [];
    const fetchFalso = async (url) => {
      llamadas.push(url);
      const pagina = Number(new URL(url).searchParams.get('page'));
      const productos = paginas[pagina - 1];
      if (productos === 'error') return { ok: false, status: 500, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ products: productos ?? [] }) };
    };
    return { fetchFalso, llamadas };
  };

  it('SH-04 recorre páginas hasta una vacía', async () => {
    const { fetchFalso, llamadas } = crearFetch([[productoShopify(1), productoShopify(2)], [productoShopify(3)]]);
    const productos = await descargarShopify(BASE, { fetch: fetchFalso, esperar: async () => {} });
    expect(productos.map((p) => p.nombre)).toEqual(['Producto 1', 'Producto 2', 'Producto 3']);
    expect(llamadas).toEqual([
      'https://shop.test/products.json?limit=250&page=1',
      'https://shop.test/products.json?limit=250&page=2',
      'https://shop.test/products.json?limit=250&page=3',
    ]);
  });

  it('SH-05 respeta el máximo de productos', async () => {
    const { fetchFalso } = crearFetch([[productoShopify(1), productoShopify(2)], [productoShopify(3)]]);
    const productos = await descargarShopify(BASE, { fetch: fetchFalso, esperar: async () => {}, max: 2 });
    expect(productos).toHaveLength(2);
  });

  it('SH-06 un error HTTP en la primera página lanza un error claro', async () => {
    const { fetchFalso } = crearFetch(['error']);
    await expect(descargarShopify(BASE, { fetch: fetchFalso, esperar: async () => {} })).rejects.toThrow(/HTTP 500/);
  });

  it('SH-08 avisa cada página leída aunque el máximo corte antes de terminarla', async () => {
    const { fetchFalso } = crearFetch([[productoShopify(1), productoShopify(2), productoShopify(3)]]);
    const paginas = [];
    await descargarShopify(BASE, { fetch: fetchFalso, esperar: async () => {}, max: 2, alPagina: (n, c) => paginas.push([n, c]) });
    expect(paginas).toEqual([[1, 3]]);
  });

  it('SH-07 espera entre páginas', async () => {
    const { fetchFalso } = crearFetch([[productoShopify(1)], [productoShopify(2)]]);
    const esperas = [];
    await descargarShopify(BASE, { fetch: fetchFalso, esperar: async (ms) => esperas.push(ms), demoraMs: 300 });
    expect(esperas).toEqual([300, 300]);
  });
});
