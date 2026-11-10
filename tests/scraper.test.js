// Integración: orquestador contra tiendas falsas locales (HTTP real, SQLite en memoria).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { scrapearTienda, AGENTE } from '../src/scraper.js';
import { abrirDb } from '../src/db.js';
import {
  levantarTienda,
  rutasTiendaGenerica,
  rutasTiendaSinSitemap,
  rutasShopify,
  rutasTiendaBloqueada,
  rutasTienda403,
  rutasTiendaVacia,
} from './tienda-falsa.js';

describe('scrapearTienda', () => {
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

  it('IN-01 tienda genérica: sitemap → JSON-LD → SQLite, respetando robots.txt', async () => {
    tienda = await levantarTienda(rutasTiendaGenerica());
    const r = await scrapearTienda(tienda.base, { db, demoraMs: 0 });
    expect(r.metodo).toBe('jsonld');
    const nombres = db.listarProductos(tienda.base).map((p) => p.nombre).sort();
    expect(nombres).toEqual(['Gorra', 'Remera', 'Zapatilla']);
    // /p/secreto bloqueado por robots: nunca se pidió
    expect(tienda.pedidos.some((p) => p.ruta === '/p/secreto')).toBe(false);
    // /blog/nota no parece producto: nunca se pidió
    expect(tienda.pedidos.some((p) => p.ruta === '/blog/nota')).toBe(false);
    const gorra = db.listarProductos(tienda.base).find((p) => p.nombre === 'Gorra');
    expect(gorra.precio).toBe(1500.5);
    expect(gorra.imagenes).toEqual([`${tienda.base}/img/Gorra.jpg`]);
    const zap = db.listarProductos(tienda.base).find((p) => p.nombre === 'Zapatilla');
    expect(zap.variantes).toHaveLength(2);
    expect(zap.disponibilidad).toBe('en_stock');
  });

  it('IN-02 registra errores (404, página sin producto) y cierra la corrida con estado', async () => {
    tienda = await levantarTienda(rutasTiendaGenerica());
    const r = await scrapearTienda(tienda.base, { db, demoraMs: 0 });
    expect(r.productos).toBe(3);
    expect(r.errores).toBe(3); // /p/rota (404), /p/sin-datos y /p/dinamico (sin JSON-LD sin navegador)
    const errores = db.listarErrores(r.corrida);
    expect(errores.find((e) => e.url.endsWith('/p/rota')).mensaje).toMatch(/404/);
    expect(errores.find((e) => e.url.endsWith('/p/sin-datos')).mensaje).toMatch(/sin productos/i);
    const [c] = db.listarCorridas();
    expect(c).toMatchObject({ estado: 'con_errores', productos: 3, errores: 3 });
  });

  it('IN-03 se identifica con su User-Agent en cada pedido', async () => {
    tienda = await levantarTienda(rutasTiendaGenerica());
    await scrapearTienda(tienda.base, { db, demoraMs: 0 });
    expect(tienda.pedidos.length).toBeGreaterThan(0);
    expect(tienda.pedidos.every((p) => p.agente === AGENTE)).toBe(true);
  });

  it('IN-04 respeta el máximo de productos', async () => {
    tienda = await levantarTienda(rutasTiendaGenerica());
    const r = await scrapearTienda(tienda.base, { db, demoraMs: 0, max: 2 });
    expect(r.productos).toBe(2);
    expect(db.listarProductos(tienda.base)).toHaveLength(2);
  });

  it('IN-05 sin sitemap descubre productos por enlaces de la página dada (mismo dominio)', async () => {
    tienda = await levantarTienda(rutasTiendaSinSitemap());
    const r = await scrapearTienda(`${tienda.base}/catalogo`, { db, demoraMs: 0 });
    expect(r.metodo).toBe('jsonld');
    expect(db.listarProductos(tienda.base).map((p) => p.nombre).sort()).toEqual(['Dos', 'Uno']);
    expect(tienda.pedidos.some((p) => p.ruta === '/contacto')).toBe(false);
  });

  it('IN-06 detecta Shopify y pagina /products.json', async () => {
    tienda = await levantarTienda(rutasShopify(3, 2));
    const r = await scrapearTienda(tienda.base, { db, demoraMs: 0 });
    expect(r.metodo).toBe('shopify');
    expect(r.productos).toBe(3);
    expect(db.listarProductos(tienda.base).map((p) => p.precio)).toEqual([10, 20, 30]);
  });

  it('IN-07 una segunda corrida actualiza sin duplicar', async () => {
    tienda = await levantarTienda(rutasTiendaGenerica());
    await scrapearTienda(tienda.base, { db, demoraMs: 0 });
    await scrapearTienda(tienda.base, { db, demoraMs: 0 });
    expect(db.listarProductos(tienda.base)).toHaveLength(3);
    expect(db.listarCorridas()).toHaveLength(2);
  });

  it('IN-08 tienda inaccesible: corrida fallida, sin excepción', async () => {
    const r = await scrapearTienda('http://127.0.0.1:1', { db, demoraMs: 0 });
    expect(r.productos).toBe(0);
    expect(db.listarCorridas()[0].estado).toBe('fallida');
  });

  it('IN-09 aplica la demora entre páginas (y Crawl-delay si es mayor)', async () => {
    tienda = await levantarTienda(rutasTiendaGenerica());
    const esperas = [];
    await scrapearTienda(tienda.base, { db, demoraMs: 5, max: 2, esperar: async (ms) => esperas.push(ms) });
    expect(esperas.length).toBeGreaterThan(0);
    expect(esperas.every((ms) => ms === 5)).toBe(true);
  });

  it('IN-11 anti-bot (redirección a verificación): corrida fallida con error explicativo', async () => {
    tienda = await levantarTienda(rutasTiendaBloqueada());
    const r = await scrapearTienda(tienda.base, { db, demoraMs: 0 });
    expect(r.estado).toBe('fallida');
    expect(r.bloqueada).toBe(true);
    const errores = db.listarErrores(r.corrida);
    expect(errores.some((e) => /bloque/i.test(e.mensaje) && /verify/.test(e.mensaje))).toBe(true);
  });

  it('IN-12c HTTP 503 con página antibot (Amazon: "automated access") se informa como bloqueo; un 503 común no', async () => {
    const paginaAmazon = '<html><body>To discuss automated access to Amazon data please contact api-services-support@amazon.com.</body></html>';
    tienda = await levantarTienda({ dinamica: () => ({ estado: 503, cuerpo: paginaAmazon }) });
    const r = await scrapearTienda(`${tienda.base}/s?k=auriculares`, { db, demoraMs: 0 });
    expect(r.bloqueada).toBe(true);
    expect(db.listarErrores(r.corrida).some((e) => /bloque.*503/i.test(e.mensaje))).toBe(true);
    await tienda.cerrar();

    tienda = await levantarTienda({ dinamica: () => ({ estado: 503, cuerpo: 'Service Unavailable' }) });
    const comun = await scrapearTienda(`${tienda.base}/s?k=auriculares`, { db, demoraMs: 0 });
    expect(comun.bloqueada).toBe(false);
  });

  it('IN-12b HTTP 418 (respuesta típica de antibots, Megatone) se informa como bloqueo', async () => {
    tienda = await levantarTienda({ dinamica: () => ({ estado: 418, cuerpo: "I'm a teapot" }) });
    const r = await scrapearTienda(tienda.base, { db, demoraMs: 0 });
    expect(r.bloqueada).toBe(true);
    expect(db.listarErrores(r.corrida).some((e) => /bloque.*418/i.test(e.mensaje))).toBe(true);
  });

  it('IN-12 HTTP 403 se informa como bloqueo', async () => {
    tienda = await levantarTienda(rutasTienda403());
    const r = await scrapearTienda(tienda.base, { db, demoraMs: 0 });
    expect(r.bloqueada).toBe(true);
    expect(db.listarErrores(r.corrida).some((e) => /bloque.*403/i.test(e.mensaje))).toBe(true);
  });

  it('IN-13 sin páginas de producto: registra un error que sugiere --patron', async () => {
    tienda = await levantarTienda(rutasTiendaVacia());
    const r = await scrapearTienda(tienda.base, { db, demoraMs: 0 });
    expect(r.estado).toBe('fallida');
    expect(r.bloqueada).toBe(false);
    expect(db.listarErrores(r.corrida).some((e) => /ninguna página de producto/i.test(e.mensaje) && /--patron/.test(e.mensaje))).toBe(true);
  });

  it('IN-14 avisa cada producto guardado con alProducto (jsonld y shopify)', async () => {
    tienda = await levantarTienda(rutasTiendaGenerica());
    const vistos = [];
    await scrapearTienda(tienda.base, { db, demoraMs: 0, alProducto: (p, i) => vistos.push([i, p.nombre]) });
    expect(vistos.map(([i]) => i)).toEqual([0, 1, 2]);
    await tienda.cerrar();
    tienda = await levantarTienda(rutasShopify(3, 2));
    const shop = [];
    await scrapearTienda(tienda.base, { db, demoraMs: 0, alProducto: (p, i) => shop.push(i) });
    expect(shop).toEqual([0, 1, 2]);
  });

  it('IN-15 una señal abortada detiene la corrida (estado cancelada)', async () => {
    tienda = await levantarTienda(rutasTiendaGenerica());
    const control = new AbortController();
    const r = await scrapearTienda(tienda.base, {
      db,
      demoraMs: 0,
      senal: control.signal,
      alProducto: () => control.abort(),
    });
    expect(r.productos).toBe(1);
    expect(r.estado).toBe('cancelada');
  });

  it('IN-10 URL inválida lanza un error claro', async () => {
    await expect(scrapearTienda('no-es-url', { db })).rejects.toThrow(/URL inválida/);
  });
});
