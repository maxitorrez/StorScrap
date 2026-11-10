import { describe, it, expect } from 'vitest';
import { PLANES } from '../src/planes.js';
import { VISTA_PREVIA, enmascarar, paraCliente } from '../src/vista-previa.js';

describe('PLANES', () => {
  it('PL-01 tres membresías con precio y límite de productos', () => {
    expect(PLANES.map(({ id, precio, limite }) => ({ id, precio, limite }))).toEqual([
      { id: 'basico', precio: 15, limite: 100 },
      { id: 'profesional', precio: 50, limite: 500 },
      { id: 'empresa', precio: 100, limite: 1200 },
    ]);
    for (const p of PLANES) {
      expect(p.nombre).toBeTruthy();
      expect(p.beneficios.length).toBeGreaterThan(0);
    }
  });

  it('PL-02 la vista previa gratis es menor que el plan más chico', () => {
    expect(VISTA_PREVIA.visibles).toBeLessThan(VISTA_PREVIA.maxProductos);
    expect(VISTA_PREVIA.maxProductos).toBeLessThan(PLANES[0].limite);
  });
});

describe('enmascarar', () => {
  it.each([
    ['Remera Azul', 'Rem•••••••'],
    ['Gorra', 'Gor••'],
    ['Ab', 'A•'],
    ['', ''],
    [null, ''],
  ])('%j → %j', (entrada, esperado) => {
    expect(enmascarar(entrada)).toBe(esperado);
  });
});

describe('paraCliente', () => {
  const producto = {
    url: 'https://t.test/p/a',
    nombre: 'Remera Azul',
    sku: 'SKU-1',
    marca: 'Acme',
    descripcion: 'secreta',
    categoria: 'Ropa',
    precio: 1000,
    moneda: 'ARS',
    disponibilidad: 'en_stock',
    imagenes: ['https://t.test/a.jpg', 'https://t.test/b.jpg'],
    variantes: [{ sku: 'x' }],
  };

  it('VP-01 los primeros productos se envían visibles con los datos de la ficha', () => {
    expect(paraCliente(producto, 0)).toEqual({
      indice: 0,
      bloqueado: false,
      imagen: 'https://t.test/a.jpg',
      nombre: 'Remera Azul',
      marca: 'Acme',
      categoria: 'Ropa',
      precio: 1000,
      moneda: 'ARS',
      disponibilidad: 'en_stock',
      variantes: 1,
    });
  });

  it('VP-02 desde el índice "visibles" el servidor NO envía datos comerciales', () => {
    const bloqueado = paraCliente(producto, VISTA_PREVIA.visibles);
    expect(bloqueado).toEqual({ indice: VISTA_PREVIA.visibles, bloqueado: true, imagen: 'https://t.test/a.jpg', nombre: 'Rem•••••••' });
    const json = JSON.stringify(bloqueado);
    for (const secreto of ['SKU-1', 'Acme', '1000', 'secreta', 'ARS', 'https://t.test/p/a']) expect(json).not.toContain(secreto);
  });

  it('VP-03 producto sin imágenes → imagen null', () => {
    expect(paraCliente({ ...producto, imagenes: [] }, 0).imagen).toBeNull();
  });
});
