// Integración: método "red" (servicios XHR/fetch) con Chromium real contra una tienda SPA local.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { scrapearTienda, descubrirServicios, AGENTE } from '../src/scraper.js';
import { abrirDb } from '../src/db.js';
import { levantarTienda, rutasTiendaSpa } from './tienda-falsa.js';

const ejecutar = promisify(execFile);
const CLI = join(import.meta.dirname, '..', 'src', 'cli.js');

describe('método red (servicios de la página)', () => {
  let db;
  let tienda;
  beforeEach(() => {
    db = abrirDb(':memory:');
  });
  afterEach(async () => {
    db.cerrar();
    await tienda?.cerrar();
    tienda = null;
  });

  it('IN-R1 captura el servicio GET de productos, pagina y guarda el catálogo completo', async () => {
    tienda = await levantarTienda(rutasTiendaSpa());
    const r = await scrapearTienda(tienda.base, { db, demoraMs: 0, metodo: 'red' });
    expect(r).toMatchObject({ metodo: 'red', productos: 5, estado: 'ok', bloqueada: false });
    const productos = db.listarProductos(tienda.base);
    expect(productos.map((p) => p.nombre).sort()).toEqual(['Item 1', 'Item 2', 'Item 3', 'Item 4', 'Item 5']);
    const i1 = productos.find((p) => p.nombre === 'Item 1');
    expect(i1).toMatchObject({ precio: 100, moneda: 'USD', url: `${tienda.base}/item/1`, disponibilidad: 'en_stock' });
    expect(i1.imagenes).toEqual([`${tienda.base}/img/1.jpg`]);
    expect(productos.find((p) => p.nombre === 'Item 5').disponibilidad).toBe('agotado');
    const paginas = tienda.pedidos.filter((p) => p.ruta.startsWith('/api/productos')).map((p) => p.ruta);
    expect(paginas).toEqual(['/api/productos?page=1&limit=2', '/api/productos?page=2&limit=2', '/api/productos?page=3&limit=2']);
    expect(tienda.pedidos.every((p) => p.agente === AGENTE)).toBe(true);
  }, 60_000);

  it('IN-R2 si el servicio responde 429 se detiene, conserva lo obtenido y marca bloqueo', async () => {
    tienda = await levantarTienda(rutasTiendaSpa({ bloquearApi: true }));
    const r = await scrapearTienda(tienda.base, { db, demoraMs: 0, metodo: 'red' });
    expect(r).toMatchObject({ productos: 2, bloqueada: true, estado: 'con_errores' });
    expect(tienda.pedidos.filter((p) => p.ruta.startsWith('/api/productos?page=3'))).toHaveLength(0);
  }, 60_000);

  it('IN-R3 respeta robots.txt: no usa ni repite servicios en rutas prohibidas', async () => {
    tienda = await levantarTienda(rutasTiendaSpa({ robots: 'User-agent: *\nDisallow: /api/\n' }));
    const r = await scrapearTienda(tienda.base, { db, demoraMs: 0, metodo: 'red' });
    expect(r.productos).toBe(0);
    expect(r.estado).toBe('fallida');
    expect(db.listarErrores(r.corrida)[0].mensaje).toMatch(/robots/i);
    expect(tienda.pedidos.some((p) => p.ruta === '/api/productos?page=2&limit=2')).toBe(false);
  }, 60_000);

  it('IN-R4 descubrirServicios lista los servicios con productos (GET y POST), sin ruido', async () => {
    tienda = await levantarTienda(rutasTiendaSpa());
    const servicios = await descubrirServicios(tienda.base);
    expect(servicios.map((s) => `${s.metodo} ${new URL(s.url).pathname}`)).toEqual(['GET /api/productos', 'POST /api/buscar']);
    expect(servicios[0]).toMatchObject({ ruta: ['data', 'items'], cantidad: 2, muestra: ['Item 1', 'Item 2'] });
    expect(JSON.parse(servicios[1].cuerpoPedido)).toMatchObject({ pagina: 1 });
  }, 60_000);

  it('IN-R5 cascada: auto sin JSON-LD prueba el método red; sin cascada (web) no abre el navegador', async () => {
    tienda = await levantarTienda(rutasTiendaSpa());
    const sinCascada = await scrapearTienda(tienda.base, { db, demoraMs: 0 });
    expect(sinCascada).toMatchObject({ metodo: 'jsonld', productos: 0, estado: 'fallida' });
    expect(tienda.pedidos.some((p) => p.ruta.startsWith('/api/productos') || p.ruta.startsWith('/api/buscar'))).toBe(false);

    const r = await scrapearTienda(tienda.base, { db, demoraMs: 0, cascada: true });
    expect(r).toMatchObject({ metodo: 'red', productos: 5 });
    expect(db.listarCorridas().find((c) => c.id === r.corrida).metodo).toBe('red');
  }, 60_000);

  it('IN-R6 cascada: no se aplica si la tienda bloqueó', async () => {
    const { rutasTienda403 } = await import('./tienda-falsa.js');
    tienda = await levantarTienda(rutasTienda403());
    let abrio = false;
    const r = await scrapearTienda(tienda.base, { db, demoraMs: 0, cascada: true, crearNavegador: async () => ((abrio = true), { cerrar: async () => {} }) });
    expect(r.bloqueada).toBe(true);
    expect(abrio).toBe(false);
  });

  it('E2E-R1 CLI: "descubrir" informa los servicios y "scrape --metodo red" guarda el catálogo', async () => {
    tienda = await levantarTienda(rutasTiendaSpa());
    const desc = await ejecutar(process.execPath, [CLI, 'descubrir', tienda.base]);
    expect(desc.stdout).toMatch(/GET .*\/api\/productos\?page=1&limit=2/);
    expect(desc.stdout).toMatch(/POST .*\/api\/buscar/);
    expect(desc.stdout).not.toMatch(/api\/config/);
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(join(tmpdir(), 'storscrap-red-'));
    try {
      const scrape = await ejecutar(process.execPath, [CLI, 'scrape', tienda.base, '--metodo', 'red', '--demora', '0', '--db', join(dir, 'r.db')]);
      expect(scrape.stdout).toMatch(/5 productos .*método red/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 90_000);
});
