// Persistencia en SQLite (módulo node:sqlite integrado, sin dependencias nativas).

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const ESQUEMA = `
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS tiendas (
  id INTEGER PRIMARY KEY,
  url TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS corridas (
  id INTEGER PRIMARY KEY,
  tienda_id INTEGER NOT NULL REFERENCES tiendas(id),
  metodo TEXT NOT NULL,
  inicio TEXT NOT NULL,
  fin TEXT,
  estado TEXT NOT NULL DEFAULT 'en_curso',
  productos INTEGER NOT NULL DEFAULT 0,
  errores INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS productos (
  id INTEGER PRIMARY KEY,
  tienda_id INTEGER NOT NULL REFERENCES tiendas(id),
  url TEXT NOT NULL,
  nombre TEXT NOT NULL,
  sku TEXT,
  marca TEXT,
  descripcion TEXT,
  categoria TEXT,
  precio REAL,
  moneda TEXT,
  disponibilidad TEXT NOT NULL DEFAULT 'desconocido',
  imagenes TEXT NOT NULL DEFAULT '[]',
  variantes TEXT NOT NULL DEFAULT '[]',
  primera_vez TEXT NOT NULL,
  ultima_vez TEXT NOT NULL,
  corrida_id INTEGER REFERENCES corridas(id),
  UNIQUE (tienda_id, url)
);
CREATE TABLE IF NOT EXISTS precios (
  id INTEGER PRIMARY KEY,
  producto_id INTEGER NOT NULL REFERENCES productos(id),
  precio REAL NOT NULL,
  moneda TEXT,
  fecha TEXT NOT NULL,
  corrida_id INTEGER REFERENCES corridas(id)
);
CREATE TABLE IF NOT EXISTS errores (
  id INTEGER PRIMARY KEY,
  corrida_id INTEGER NOT NULL REFERENCES corridas(id),
  url TEXT NOT NULL,
  mensaje TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_precios_producto ON precios(producto_id, id);
`;

const plano = (fila) => (fila ? { ...fila } : fila);
const ahora = () => new Date().toISOString();

export function normalizarTienda(url) {
  return new URL(url).origin;
}

export function abrirDb(ruta) {
  if (ruta !== ':memory:') mkdirSync(dirname(ruta), { recursive: true });
  const db = new DatabaseSync(ruta);
  db.exec(ESQUEMA);

  const q = {
    tienda: db.prepare('INSERT INTO tiendas (url) VALUES (?) ON CONFLICT(url) DO UPDATE SET url = excluded.url RETURNING id'),
    corrida: db.prepare('INSERT INTO corridas (tienda_id, metodo, inicio) VALUES (?, ?, ?) RETURNING id'),
    tiendaDeCorrida: db.prepare('SELECT tienda_id FROM corridas WHERE id = ?'),
    cerrar: db.prepare('UPDATE corridas SET fin = ?, estado = ?, productos = ?, errores = ?, metodo = COALESCE(?, metodo) WHERE id = ?'),
    upsert: db.prepare(`
      INSERT INTO productos (tienda_id, url, nombre, sku, marca, descripcion, categoria, precio, moneda,
                             disponibilidad, imagenes, variantes, primera_vez, ultima_vez, corrida_id)
      VALUES (:tienda, :url, :nombre, :sku, :marca, :descripcion, :categoria, :precio, :moneda,
              :disponibilidad, :imagenes, :variantes, :fecha, :fecha, :corrida)
      ON CONFLICT (tienda_id, url) DO UPDATE SET
        nombre = excluded.nombre, sku = excluded.sku, marca = excluded.marca, descripcion = excluded.descripcion,
        categoria = excluded.categoria, precio = excluded.precio, moneda = excluded.moneda,
        disponibilidad = excluded.disponibilidad, imagenes = excluded.imagenes, variantes = excluded.variantes,
        ultima_vez = excluded.ultima_vez, corrida_id = excluded.corrida_id
      RETURNING id`),
    ultimoPrecio: db.prepare('SELECT precio FROM precios WHERE producto_id = ? ORDER BY id DESC LIMIT 1'),
    insPrecio: db.prepare('INSERT INTO precios (producto_id, precio, moneda, fecha, corrida_id) VALUES (?, ?, ?, ?, ?)'),
    insError: db.prepare('INSERT INTO errores (corrida_id, url, mensaje) VALUES (?, ?, ?)'),
    errores: db.prepare('SELECT url, mensaje FROM errores WHERE corrida_id = ? ORDER BY id'),
    productos: db.prepare(`SELECT p.* FROM productos p JOIN tiendas t ON t.id = p.tienda_id WHERE t.url = ? ORDER BY p.id`),
    todos: db.prepare(`SELECT t.url AS tienda, p.* FROM productos p JOIN tiendas t ON t.id = p.tienda_id ORDER BY p.id`),
    corridas: db.prepare(`SELECT c.*, t.url AS tienda FROM corridas c JOIN tiendas t ON t.id = c.tienda_id ORDER BY c.id DESC`),
    historial: db.prepare(`SELECT pr.precio, pr.moneda, pr.fecha FROM precios pr JOIN productos p ON p.id = pr.producto_id
                           WHERE p.url = ? ORDER BY pr.id`),
  };

  const decodificar = (fila) => {
    const p = plano(fila);
    p.imagenes = JSON.parse(p.imagenes);
    p.variantes = JSON.parse(p.variantes);
    return p;
  };

  return {
    iniciarCorrida(tiendaUrl, metodo) {
      const { id: tienda } = q.tienda.get(normalizarTienda(tiendaUrl));
      return Number(q.corrida.get(tienda, metodo, ahora()).id);
    },

    cerrarCorrida(corrida, { estado, productos, errores, metodo = null }) {
      q.cerrar.run(ahora(), estado, productos, errores, metodo, corrida);
    },

    guardarProducto(corrida, p) {
      if (!p?.url) throw new Error('Producto sin url');
      if (!p.nombre) throw new Error(`Producto sin nombre: ${p.url}`);
      const fila = q.tiendaDeCorrida.get(corrida);
      if (!fila) throw new Error(`Corrida inexistente: ${corrida}`);
      const fecha = ahora();
      const precio = p.precio ?? null;
      const { id } = q.upsert.get({
        tienda: fila.tienda_id,
        url: p.url,
        nombre: p.nombre,
        sku: p.sku ?? null,
        marca: p.marca ?? null,
        descripcion: p.descripcion ?? null,
        categoria: p.categoria ?? null,
        precio,
        moneda: p.moneda ?? null,
        disponibilidad: p.disponibilidad ?? 'desconocido',
        imagenes: JSON.stringify(p.imagenes ?? []),
        variantes: JSON.stringify(p.variantes ?? []),
        fecha,
        corrida,
      });
      if (precio != null && q.ultimoPrecio.get(id)?.precio !== precio) {
        q.insPrecio.run(id, precio, p.moneda ?? null, fecha, corrida);
      }
      return Number(id);
    },

    registrarError(corrida, url, mensaje) {
      q.insError.run(corrida, url, String(mensaje));
    },

    listarErrores: (corrida) => q.errores.all(corrida).map(plano),
    listarProductos: (tiendaUrl) => q.productos.all(normalizarTienda(tiendaUrl)).map(decodificar),
    listarTodos: () => q.todos.all().map(decodificar),
    listarCorridas: () => q.corridas.all().map(plano),
    historialPrecios: (url) => q.historial.all(url).map(plano),
    cerrar: () => db.close(),
  };
}
