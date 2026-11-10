// Unitarias: detección de servicios (XHR/fetch) que devuelven productos, normalización y paginación.
import { describe, it, expect } from 'vitest';
import { buscarListas, aProductoApi, analizarCapturas, siguientePedido, valorEnRuta } from '../src/api-red.js';

const BASE = 'https://tienda.test/catalogo';

describe('buscarListas', () => {
  it('AR-01 encuentra la lista de productos anidada y descarta listas que no lo son', () => {
    const json = {
      meta: { total: 2 },
      menu: [{ titulo: 'Inicio', link: '/' }],
      data: { items: [{ id: 1, name: 'Remera', price: 1000 }, { id: 2, name: 'Gorra', price: 500 }] },
    };
    const listas = buscarListas(json);
    expect(listas[0].ruta).toEqual(['data', 'items']);
    expect(listas[0].items).toHaveLength(2);
    expect(listas.some((l) => l.ruta.join('.') === 'menu')).toBe(false);
  });

  it('AR-02 acepta una lista en la raíz y ordena por puntaje (más productos primero)', () => {
    const json = [{ title: 'A', precio: '1.200,50' }, { title: 'B', precio: 3 }, { title: 'C', precio: 4 }];
    const [l] = buscarListas(json);
    expect(l.ruta).toEqual([]);
    expect(l.items).toHaveLength(3);
  });

  it('AR-03 sin productos (configuración, vacío, primitivos) devuelve []', () => {
    expect(buscarListas({ moneda: 'ARS', flags: [1, 2, 3] })).toEqual([]);
    expect(buscarListas([])).toEqual([]);
    expect(buscarListas(null)).toEqual([]);
    expect(buscarListas('texto')).toEqual([]);
  });

  it('AR-04 no se cuelga con JSON muy profundo', () => {
    let nodo = { name: 'x', price: 1 };
    for (let i = 0; i < 5000; i++) nodo = { hijo: nodo };
    expect(() => buscarListas(nodo)).not.toThrow();
  });
});

describe('valorEnRuta', () => {
  it('AR-05 recorre la ruta y devuelve undefined si no existe', () => {
    expect(valorEnRuta({ a: { b: [1] } }, ['a', 'b'])).toEqual([1]);
    expect(valorEnRuta([1, 2], [])).toEqual([1, 2]);
    expect(valorEnRuta({ a: 1 }, ['x', 'y'])).toBeUndefined();
  });
});

describe('aProductoApi', () => {
  it('AR-06 normaliza nombres de campo habituales al formato común', () => {
    const p = aProductoApi(
      {
        id: 77,
        title: 'Zapatilla Run',
        sku: 'ZR-1',
        brand: { name: 'Marca' },
        category: 'Calzado',
        price: { amount: '12.999,90', currency: 'ARS' },
        images: [{ src: '/img/zr.jpg' }, 'https://cdn.test/zr2.jpg'],
        url: '/p/zapatilla-run',
        available: true,
      },
      { base: BASE },
    );
    expect(p).toMatchObject({
      nombre: 'Zapatilla Run',
      sku: 'ZR-1',
      marca: 'Marca',
      categoria: 'Calzado',
      precio: 12999.9,
      moneda: 'ARS',
      disponibilidad: 'en_stock',
      url: 'https://tienda.test/p/zapatilla-run',
      imagenes: ['https://tienda.test/img/zr.jpg', 'https://cdn.test/zr2.jpg'],
      variantes: [],
    });
  });

  it('AR-07 sin URL propia genera una URL estable a partir del id; stock numérico 0 = agotado', () => {
    const p = aProductoApi({ productId: 'A9', nombre: 'Taza', precio: 10, moneda: 'USD', stock: 0 }, { base: BASE });
    expect(p.url).toBe('https://tienda.test/catalogo#producto-A9');
    expect(p.sku).toBe('A9');
    expect(p.disponibilidad).toBe('agotado');
  });

  it('AR-08 sin nombre no es un producto', () => {
    expect(aProductoApi({ id: 1, price: 3 }, { base: BASE })).toBeNull();
    expect(aProductoApi(null, { base: BASE })).toBeNull();
  });

  it('AR-09 rechaza URLs de producto con esquema peligroso', () => {
    const p = aProductoApi({ id: 5, name: 'X', price: 1, url: 'javascript:alert(1)' }, { base: BASE });
    expect(p.url).toBe('https://tienda.test/catalogo#producto-5');
  });
});

describe('analizarCapturas', () => {
  const captura = (url, cuerpo, extra = {}) => ({ url, metodo: 'GET', estado: 200, cuerpoPedido: null, encabezados: {}, json: cuerpo, ...extra });

  it('AR-10 ordena los servicios por puntaje e informa ruta, cantidad y muestra', () => {
    const r = analizarCapturas(
      [
        captura('https://tienda.test/api/config', { moneda: 'ARS' }),
        captura('https://tienda.test/api/destacados', { items: [{ name: 'A', price: 1 }] }),
        captura('https://tienda.test/api/productos?page=1', { data: [1, 2, 3].map((i) => ({ id: i, name: `P${i}`, price: i })) }),
      ],
      BASE,
    );
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ url: 'https://tienda.test/api/productos?page=1', metodo: 'GET', ruta: ['data'], cantidad: 3 });
    expect(r[0].muestra).toEqual(['P1', 'P2', 'P3']);
  });

  it('AR-11 ignora respuestas con error HTTP', () => {
    expect(analizarCapturas([captura('https://t.test/api', [{ name: 'A', price: 1 }], { estado: 500 })], BASE)).toEqual([]);
  });
});

describe('siguientePedido', () => {
  const pedido = (url, cuerpoPedido = null, metodo = 'GET') => ({ url, metodo, cuerpoPedido, encabezados: {} });

  it('AR-12 incrementa el número de página en la query', () => {
    expect(siguientePedido(pedido('https://t.test/api?page=1&limit=2'), { cantidad: 2 }).url).toBe('https://t.test/api?page=2&limit=2');
  });

  it('AR-13 incrementa offset/_from y su par _to en la cantidad de ítems', () => {
    expect(siguientePedido(pedido('https://t.test/api?offset=0&limit=20'), { cantidad: 20 }).url).toBe('https://t.test/api?offset=20&limit=20');
    expect(siguientePedido(pedido('https://t.test/api?_from=0&_to=9'), { cantidad: 10 }).url).toBe('https://t.test/api?_from=10&_to=19');
  });

  it('AR-14 incrementa la página dentro del cuerpo JSON de un POST (también anidada)', () => {
    const sig = siguientePedido(pedido('https://t.test/api/buscar', JSON.stringify({ variables: { pagina: 1, porPagina: 2 } }), 'POST'), { cantidad: 2 });
    expect(sig.metodo).toBe('POST');
    expect(JSON.parse(sig.cuerpoPedido)).toEqual({ variables: { pagina: 2, porPagina: 2 } });
  });

  it('AR-15 sin parámetro de paginación devuelve null', () => {
    expect(siguientePedido(pedido('https://t.test/api?q=remera'), { cantidad: 5 })).toBeNull();
    expect(siguientePedido(pedido('https://t.test/api', 'no-es-json', 'POST'), { cantidad: 5 })).toBeNull();
  });
});
