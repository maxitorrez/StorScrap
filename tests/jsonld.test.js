import { describe, it, expect } from 'vitest';
import { extraerProductos, parsearPrecio, normalizarDisponibilidad } from '../src/jsonld.js';

const envolver = (...bloques) =>
  `<html><head>${bloques
    .map((b) => `<script type="application/ld+json">${typeof b === 'string' ? b : JSON.stringify(b)}</script>`)
    .join('\n')}</head><body></body></html>`;

const URL_PAGINA = 'https://tienda.test/p/remera-azul';

describe('parsearPrecio', () => {
  it.each([
    [1299.99, 1299.99],
    ['1299.99', 1299.99],
    ['1.299,99', 1299.99],
    ['1,299.99', 1299.99],
    ['$ 2.500', 2500],
    ['0', 0],
  ])('%j → %j', (entrada, esperado) => {
    expect(parsearPrecio(entrada)).toBe(esperado);
  });

  it.each([[null], [undefined], [''], ['gratis'], [NaN], [-5]])('%j → null', (entrada) => {
    expect(parsearPrecio(entrada)).toBeNull();
  });
});

describe('normalizarDisponibilidad', () => {
  it.each([
    ['https://schema.org/InStock', 'en_stock'],
    ['http://schema.org/InStock', 'en_stock'],
    ['InStock', 'en_stock'],
    ['https://schema.org/LimitedAvailability', 'en_stock'],
    ['https://schema.org/OutOfStock', 'agotado'],
    ['SoldOut', 'agotado'],
    ['https://schema.org/PreOrder', 'preventa'],
    [undefined, 'desconocido'],
    ['algo raro', 'desconocido'],
  ])('%j → %s', (entrada, esperado) => {
    expect(normalizarDisponibilidad(entrada)).toBe(esperado);
  });
});

describe('extraerProductos', () => {
  it('JL-01 extrae un Product simple con todos los campos', () => {
    const html = envolver({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: 'Remera Azul',
      sku: 'REM-AZ-01',
      brand: { '@type': 'Brand', name: 'Marca X' },
      description: 'Remera de algodón',
      category: 'Ropa > Remeras',
      image: ['/img/a.jpg', 'https://cdn.test/b.jpg'],
      offers: { '@type': 'Offer', price: '1299.99', priceCurrency: 'ARS', availability: 'https://schema.org/InStock' },
    });
    expect(extraerProductos(html, URL_PAGINA)).toEqual([
      {
        url: URL_PAGINA,
        nombre: 'Remera Azul',
        sku: 'REM-AZ-01',
        marca: 'Marca X',
        descripcion: 'Remera de algodón',
        categoria: 'Ropa > Remeras',
        precio: 1299.99,
        moneda: 'ARS',
        disponibilidad: 'en_stock',
        imagenes: ['https://tienda.test/img/a.jpg', 'https://cdn.test/b.jpg'],
        variantes: [],
      },
    ]);
  });

  it('JL-02 encuentra productos dentro de @graph y con @type en arreglo', () => {
    const html = envolver({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebPage', name: 'Página' },
        { '@type': ['Product', 'Thing'], name: 'Gorra', offers: { price: 500, priceCurrency: 'USD' } },
      ],
    });
    const [p] = extraerProductos(html, URL_PAGINA);
    expect(p.nombre).toBe('Gorra');
    expect(p.precio).toBe(500);
    expect(p.moneda).toBe('USD');
  });

  it('JL-03 usa lowPrice de AggregateOffer y la primera oferta de un arreglo', () => {
    const agregada = envolver({ '@type': 'Product', name: 'A', offers: { '@type': 'AggregateOffer', lowPrice: '10', highPrice: '20', priceCurrency: 'EUR' } });
    expect(extraerProductos(agregada, URL_PAGINA)[0].precio).toBe(10);
    const arreglo = envolver({ '@type': 'Product', name: 'B', offers: [{ price: '7', priceCurrency: 'EUR' }, { price: '9' }] });
    expect(extraerProductos(arreglo, URL_PAGINA)[0].precio).toBe(7);
  });

  it('JL-04 imagen como string u ImageObject y marca como string', () => {
    const html = envolver(
      { '@type': 'Product', name: 'C', image: 'c.jpg', brand: 'Acme' },
      { '@type': 'Product', name: 'D', image: { '@type': 'ImageObject', url: 'https://cdn.test/d.jpg' } },
    );
    const [c, d] = extraerProductos(html, URL_PAGINA);
    expect(c.imagenes).toEqual(['https://tienda.test/p/c.jpg']);
    expect(c.marca).toBe('Acme');
    expect(d.imagenes).toEqual(['https://cdn.test/d.jpg']);
  });

  it('JL-05 ProductGroup con hasVariant genera variantes', () => {
    const html = envolver({
      '@type': 'ProductGroup',
      name: 'Zapatilla',
      productGroupID: 'ZAP',
      hasVariant: [
        { '@type': 'Product', sku: 'ZAP-40', name: 'Zapatilla 40', offers: { price: '100', availability: 'InStock' } },
        { '@type': 'Product', sku: 'ZAP-41', name: 'Zapatilla 41', offers: { price: '110', availability: 'OutOfStock' } },
      ],
    });
    const productos = extraerProductos(html, URL_PAGINA);
    expect(productos).toHaveLength(1);
    const [p] = productos;
    expect(p.nombre).toBe('Zapatilla');
    expect(p.sku).toBe('ZAP');
    expect(p.precio).toBe(100);
    expect(p.disponibilidad).toBe('en_stock');
    expect(p.variantes).toEqual([
      { sku: 'ZAP-40', nombre: 'Zapatilla 40', precio: 100, disponibilidad: 'en_stock' },
      { sku: 'ZAP-41', nombre: 'Zapatilla 41', precio: 110, disponibilidad: 'agotado' },
    ]);
  });

  it('JL-06 ignora bloques JSON inválidos sin romper los válidos', () => {
    const html = envolver('{ esto no es json', { '@type': 'Product', name: 'E' });
    expect(extraerProductos(html, URL_PAGINA).map((p) => p.nombre)).toEqual(['E']);
  });

  it('JL-07 sin JSON-LD o sin Product devuelve arreglo vacío', () => {
    expect(extraerProductos('<html><body>hola</body></html>', URL_PAGINA)).toEqual([]);
    expect(extraerProductos(envolver({ '@type': 'Organization', name: 'X' }), URL_PAGINA)).toEqual([]);
    expect(extraerProductos('', URL_PAGINA)).toEqual([]);
  });

  it('JL-08 descarta productos sin nombre', () => {
    expect(extraerProductos(envolver({ '@type': 'Product', sku: 'X' }), URL_PAGINA)).toEqual([]);
  });

  it('JL-09 usa la url del producto si la declara (absolutizada)', () => {
    const html = envolver({ '@type': 'Product', name: 'F', url: '/p/f?ref=1' });
    expect(extraerProductos(html, URL_PAGINA)[0].url).toBe('https://tienda.test/p/f?ref=1');
  });

  it('JL-10 acepta atributos extra en la etiqueta script y comillas simples', () => {
    const html = `<script data-x="1" type='application/ld+json' >{"@type":"Product","name":"G"}</script>`;
    expect(extraerProductos(html, URL_PAGINA)[0].nombre).toBe('G');
  });

  it('JL-11 encuentra productos dentro de ItemList', () => {
    const html = envolver({
      '@type': 'ItemList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, item: { '@type': 'Product', name: 'H1' } },
        { '@type': 'ListItem', position: 2, item: { '@type': 'Product', name: 'H2' } },
      ],
    });
    expect(extraerProductos(html, URL_PAGINA).map((p) => p.nombre)).toEqual(['H1', 'H2']);
  });
});
