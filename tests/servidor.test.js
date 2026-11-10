// Integración del servidor web: estáticos, planes y streaming SSE de la vista previa.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { crearServidor } from '../src/servidor.js';
import { abrirDb } from '../src/db.js';
import { VISTA_PREVIA } from '../src/vista-previa.js';
import { levantarTienda, rutasShopify } from './tienda-falsa.js';

/** Lee un stream SSE completo y devuelve [{evento, datos}]. */
async function leerSse(respuesta) {
  const texto = await respuesta.text();
  return texto
    .split('\n\n')
    .filter((b) => b.trim())
    .map((bloque) => {
      const evento = /^event: (.+)$/m.exec(bloque)?.[1];
      const datos = /^data: (.+)$/m.exec(bloque)?.[1];
      return { evento, datos: datos ? JSON.parse(datos) : null };
    });
}

describe('servidor web', () => {
  let tienda;
  let servidor;
  let base;
  let db;

  beforeAll(async () => {
    tienda = await levantarTienda(rutasShopify(40, 25));
    db = abrirDb(':memory:');
    servidor = crearServidor({ db, demoraMs: 0, permitirRedLocal: true });
    await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${servidor.address().port}`;
  });
  afterAll(async () => {
    await new Promise((ok) => servidor.close(ok));
    db.cerrar();
    await tienda.cerrar();
  });

  it('SV-01 GET / sirve la página con el campo de URL', async () => {
    const r = await fetch(base + '/');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toMatch(/text\/html/);
    const html = await r.text();
    expect(html).toMatch(/id="url-tienda"/);
  });

  it('SV-02 sirve estáticos con su tipo y cabeceras de seguridad', async () => {
    const css = await fetch(base + '/estilos.css');
    expect(css.status).toBe(200);
    expect(css.headers.get('content-type')).toMatch(/text\/css/);
    expect(css.headers.get('x-content-type-options')).toBe('nosniff');
    const logo = await fetch(base + '/logo.svg');
    expect(logo.headers.get('content-type')).toMatch(/image\/svg\+xml/);
  });

  it.each(['/../package.json', '/..%2fpackage.json', '/%2e%2e/%2e%2e/package.json', '/public/../src/db.js', '/....//package.json'])(
    'SV-03 bloquea path traversal %s',
    async (ruta) => {
      const r = await fetch(base + ruta);
      expect(r.status).toBe(404);
      expect(await r.text()).not.toMatch(/"name": "storscrap"|DatabaseSync/);
    },
  );

  it('SV-04 GET /api/planes devuelve las membresías', async () => {
    const r = await fetch(base + '/api/planes');
    const { planes, vistaPrevia } = await r.json();
    expect(planes.map((p) => p.limite)).toEqual([100, 500, 1200]);
    expect(vistaPrevia).toEqual(VISTA_PREVIA);
  });

  it('SV-05 /api/scrape transmite inicio → productos (parcialmente bloqueados) → fin', async () => {
    const r = await fetch(`${base}/api/scrape?url=${encodeURIComponent(tienda.base)}`);
    expect(r.headers.get('content-type')).toMatch(/text\/event-stream/);
    const eventos = await leerSse(r);
    expect(eventos[0]).toMatchObject({ evento: 'inicio', datos: { metodo: 'shopify' } });
    const productos = eventos.filter((e) => e.evento === 'producto').map((e) => e.datos);
    expect(productos).toHaveLength(VISTA_PREVIA.maxProductos);
    expect(productos.filter((p) => !p.bloqueado)).toHaveLength(VISTA_PREVIA.visibles);
    expect(productos.slice(0, VISTA_PREVIA.visibles).every((p) => p.precio != null && !p.bloqueado)).toBe(true);
    expect(productos.slice(VISTA_PREVIA.visibles).every((p) => p.bloqueado && p.precio === undefined && /•/.test(p.nombre))).toBe(true);
    expect(productos.map((p) => p.indice)).toEqual([...Array(VISTA_PREVIA.maxProductos).keys()]);
    const fin = eventos.at(-1);
    expect(fin.evento).toBe('fin');
    expect(fin.datos).toMatchObject({ productos: VISTA_PREVIA.maxProductos, visibles: VISTA_PREVIA.visibles, limiteAlcanzado: true });
  });

  it('SV-06 URL inválida o interna → evento "fallo" (sin scrapear)', async () => {
    const r = await fetch(`${base}/api/scrape?url=${encodeURIComponent('ftp://x')}`);
    const eventos = await leerSse(r);
    expect(eventos).toEqual([{ evento: 'fallo', datos: { mensaje: expect.stringMatching(/URL/i) } }]);
  });

  it('SV-07 en modo público (sin permitirRedLocal) rechaza localhost', async () => {
    const publico = crearServidor({ db, demoraMs: 0 });
    await new Promise((ok) => publico.listen(0, '127.0.0.1', ok));
    try {
      const r = await fetch(`http://127.0.0.1:${publico.address().port}/api/scrape?url=${encodeURIComponent(tienda.base)}`);
      const [e] = await leerSse(r);
      expect(e.evento).toBe('fallo');
      expect(e.datos.mensaje).toMatch(/red interna|privada/i);
    } finally {
      await new Promise((ok) => publico.close(ok));
    }
  });

  it('SV-08 tienda bloqueada → fin con bloqueada=true y mensaje', async () => {
    const r = await fetch(`${base}/api/scrape?url=${encodeURIComponent('http://127.0.0.1:1')}`);
    const fin = (await leerSse(r)).at(-1);
    expect(fin.evento).toBe('fin');
    expect(fin.datos.productos).toBe(0);
    expect(fin.datos.mensaje).toBeTruthy();
  });

  it('SV-10 el progreso que ve el cliente es legible y no expone el registro técnico', async () => {
    const { mensajeParaCliente } = await import('../src/servidor.js');
    expect(mensajeParaCliente('  12 páginas de producto candidatas')).toBe('Encontramos 12 páginas de producto. Leyéndolas…');
    expect(mensajeParaCliente('  página 2 · 50 productos')).toBe('Catálogo: página 2 leída (50 productos).');
    expect(mensajeParaCliente('  ✓ https://t.test/p/remera%20azul')).toBe('Producto leído: /p/remera azul');
    expect(mensajeParaCliente('Tienda https://t.test · método shopify')).toBeNull();
    expect(mensajeParaCliente('  ✗ https://t.test/p/x: HTTP 404')).toBeNull();
    const r = await fetch(`${base}/api/scrape?url=${encodeURIComponent(tienda.base)}`);
    const progreso = (await leerSse(r)).filter((e) => e.evento === 'progreso');
    expect(progreso.length).toBeGreaterThan(0);
    expect(progreso.every((e) => !/método|Tienda http/.test(e.datos.mensaje))).toBe(true);
  });

  it('SV-09 ruta inexistente → 404 y método no permitido → 405', async () => {
    expect((await fetch(base + '/no-existe')).status).toBe(404);
    expect((await fetch(base + '/api/scrape', { method: 'POST' })).status).toBe(405);
  });
});
