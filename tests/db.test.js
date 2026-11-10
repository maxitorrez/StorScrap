import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { abrirDb } from '../src/db.js';

const producto = (extra = {}) => ({
  url: 'https://t.test/p/a',
  nombre: 'A',
  sku: 'A1',
  marca: 'M',
  descripcion: 'd',
  categoria: 'c',
  precio: 10,
  moneda: 'ARS',
  disponibilidad: 'en_stock',
  imagenes: ['https://t.test/a.jpg'],
  variantes: [{ sku: 'A1-x', nombre: 'x', precio: 10, disponibilidad: 'en_stock' }],
  ...extra,
});

describe('db', () => {
  let db;
  beforeEach(() => {
    db = abrirDb(':memory:');
  });
  afterEach(() => db.cerrar());

  it('DB-01 registra tienda y corrida, y guarda productos', () => {
    const corrida = db.iniciarCorrida('https://t.test', 'jsonld');
    db.guardarProducto(corrida, producto());
    db.cerrarCorrida(corrida, { estado: 'ok', productos: 1, errores: 0 });
    const [p] = db.listarProductos('https://t.test');
    expect(p).toMatchObject({ url: 'https://t.test/p/a', nombre: 'A', precio: 10, disponibilidad: 'en_stock' });
    expect(p.imagenes).toEqual(['https://t.test/a.jpg']);
    expect(p.variantes).toHaveLength(1);
    const [c] = db.listarCorridas();
    expect(c).toMatchObject({ tienda: 'https://t.test', metodo: 'jsonld', estado: 'ok', productos: 1, errores: 0 });
    expect(c.fin).toBeTruthy();
  });

  it('DB-02 volver a guardar la misma url actualiza (no duplica)', () => {
    const c1 = db.iniciarCorrida('https://t.test', 'jsonld');
    db.guardarProducto(c1, producto());
    const c2 = db.iniciarCorrida('https://t.test', 'jsonld');
    db.guardarProducto(c2, producto({ precio: 15, nombre: 'A nuevo' }));
    const productos = db.listarProductos('https://t.test');
    expect(productos).toHaveLength(1);
    expect(productos[0]).toMatchObject({ precio: 15, nombre: 'A nuevo' });
  });

  it('DB-03 guarda historial de precios solo cuando el precio cambia', () => {
    const c1 = db.iniciarCorrida('https://t.test', 'jsonld');
    db.guardarProducto(c1, producto({ precio: 10 }));
    const c2 = db.iniciarCorrida('https://t.test', 'jsonld');
    db.guardarProducto(c2, producto({ precio: 10 }));
    const c3 = db.iniciarCorrida('https://t.test', 'jsonld');
    db.guardarProducto(c3, producto({ precio: 12 }));
    expect(db.historialPrecios('https://t.test/p/a').map((h) => h.precio)).toEqual([10, 12]);
  });

  it('DB-04 la misma url en tiendas distintas son productos distintos', () => {
    const c1 = db.iniciarCorrida('https://t.test', 'jsonld');
    db.guardarProducto(c1, producto());
    const c2 = db.iniciarCorrida('https://otra.test', 'jsonld');
    db.guardarProducto(c2, producto());
    expect(db.listarProductos('https://t.test')).toHaveLength(1);
    expect(db.listarProductos('https://otra.test')).toHaveLength(1);
  });

  it('DB-05 producto sin precio ni campos opcionales se guarda', () => {
    const c = db.iniciarCorrida('https://t.test', 'jsonld');
    db.guardarProducto(c, { url: 'https://t.test/p/b', nombre: 'B', precio: null, imagenes: [], variantes: [] });
    const [p] = db.listarProductos('https://t.test');
    expect(p).toMatchObject({ nombre: 'B', precio: null, sku: null, disponibilidad: 'desconocido' });
    expect(db.historialPrecios('https://t.test/p/b')).toEqual([]);
  });

  it('DB-06 rechaza productos sin url o sin nombre', () => {
    const c = db.iniciarCorrida('https://t.test', 'jsonld');
    expect(() => db.guardarProducto(c, { nombre: 'X' })).toThrow(/url/);
    expect(() => db.guardarProducto(c, { url: 'https://t.test/x' })).toThrow(/nombre/);
  });

  it('DB-07 guarda errores por url en la corrida', () => {
    const c = db.iniciarCorrida('https://t.test', 'jsonld');
    db.registrarError(c, 'https://t.test/p/rota', 'HTTP 404');
    expect(db.listarErrores(c)).toEqual([{ url: 'https://t.test/p/rota', mensaje: 'HTTP 404' }]);
  });
});
