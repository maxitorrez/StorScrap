// Adaptador Mercado Libre: API oficial (OAuth client_credentials + /sites/{SITE}/search).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createServer } from 'node:http';
import { sitioMl, consultaMl, normalizarMl, descargarMl } from '../src/adapters/mercadolibre.js';
import { scrapearTienda } from '../src/scraper.js';
import { abrirDb } from '../src/db.js';

describe('sitioMl / consultaMl', () => {
  it('ML-01 reconoce los dominios de Mercado Libre por país y nada más', () => {
    expect(sitioMl('https://www.mercadolibre.com.ar/')).toBe('MLA');
    expect(sitioMl('https://listado.mercadolibre.com.ar/heladera')).toBe('MLA');
    expect(sitioMl('https://www.mercadolibre.com.mx/')).toBe('MLM');
    expect(sitioMl('https://www.mercadolivre.com.br/')).toBe('MLB');
    expect(sitioMl('https://mercadolibre.com.ar.evil.test/')).toBeNull();
    expect(sitioMl('https://www.fravega.com/')).toBeNull();
  });

  it('ML-02 arma la búsqueda desde la URL: listado, tienda oficial, categoría o portada', () => {
    expect(consultaMl('https://listado.mercadolibre.com.ar/heladera-no-frost')).toEqual({ q: 'heladera no frost' });
    expect(consultaMl('https://www.mercadolibre.com.ar/?official_store_id=1234')).toEqual({ official_store_id: '1234' });
    expect(consultaMl('https://listado.mercadolibre.com.ar/_CustId_98765')).toEqual({ seller_id: '98765' });
    expect(consultaMl('https://www.mercadolibre.com.ar/c/MLA1051')).toEqual({ category: 'MLA1051' });
    expect(consultaMl('https://www.mercadolibre.com.ar/')).toEqual({});
  });

  it('ML-03 normaliza un resultado de búsqueda', () => {
    const p = normalizarMl({
      id: 'MLA123',
      title: 'Heladera No Frost 300 L',
      price: 899999.5,
      currency_id: 'ARS',
      permalink: 'https://articulo.mercadolibre.com.ar/MLA-123-heladera',
      thumbnail: 'http://http2.mlstatic.com/D_123-I.jpg',
      available_quantity: 3,
      category_id: 'MLA1576',
      attributes: [{ id: 'BRAND', value_name: 'Samsung' }],
    });
    expect(p).toEqual({
      url: 'https://articulo.mercadolibre.com.ar/MLA-123-heladera',
      nombre: 'Heladera No Frost 300 L',
      sku: 'MLA123',
      marca: 'Samsung',
      descripcion: null,
      categoria: 'MLA1576',
      precio: 899999.5,
      moneda: 'ARS',
      disponibilidad: 'en_stock',
      imagenes: ['https://http2.mlstatic.com/D_123-I.jpg'],
      variantes: [],
    });
    expect(normalizarMl({ id: 'X', title: '', permalink: 'https://x' })).toBeNull();
  });
});

/** API falsa: token por client_credentials, búsqueda paginada con tope de offset y categorías. */
function apiFalsa({ total = 120, topeOffset = 1000 } = {}) {
  const pedidos = [];
  const servidor = createServer(async (req, res) => {
    let cuerpo = '';
    for await (const t of req) cuerpo += t;
    const url = new URL(req.url, 'http://x');
    pedidos.push({ metodo: req.method, ruta: url.pathname + url.search, auth: req.headers.authorization ?? null, cuerpo });
    const json = (estado, datos) => {
      res.writeHead(estado, { 'content-type': 'application/json' });
      res.end(JSON.stringify(datos));
    };
    if (url.pathname === '/oauth/token' && req.method === 'POST') {
      const f = new URLSearchParams(cuerpo);
      if (f.get('grant_type') !== 'client_credentials' || f.get('client_id') !== 'app-1' || f.get('client_secret') !== 's3creto') return json(400, { error: 'invalid_client' });
      return json(200, { access_token: 'TOKEN-OK', token_type: 'bearer', expires_in: 21600 });
    }
    if (req.headers.authorization !== 'Bearer TOKEN-OK') return json(403, { message: 'forbidden', code: 'PA_UNAUTHORIZED_RESULT_FROM_POLICIES' });
    if (url.pathname === '/sites/MLA/categories') return json(200, [{ id: 'MLA1', name: 'A' }, { id: 'MLA2', name: 'B' }]);
    if (url.pathname === '/sites/MLA/search') {
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const limit = Math.min(Number(url.searchParams.get('limit') ?? 50), 50);
      if (offset + limit > topeOffset) return json(400, { message: 'The requested offset is higher than the allowed.' });
      const cat = url.searchParams.get('category');
      const base = Array.from({ length: total }, (_, i) => ({ id: `MLA${i + 1}`, title: `Item ${i + 1}`, price: (i + 1) * 100, currency_id: 'ARS', permalink: `https://articulo.mercadolibre.com.ar/MLA-${i + 1}`, available_quantity: 1, category_id: i % 2 ? 'MLA2' : 'MLA1' }));
      const lista = cat ? base.filter((x) => x.category_id === cat) : base;
      return json(200, { paging: { total: lista.length, offset, limit }, results: lista.slice(offset, offset + limit) });
    }
    json(404, { message: 'not found' });
  });
  return {
    pedidos,
    abrir: () => new Promise((ok) => servidor.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${servidor.address().port}`))),
    cerrar: () => new Promise((ok) => servidor.close(ok)),
  };
}

describe('descargarMl contra API falsa', () => {
  let api;
  let base;
  beforeEach(async () => {
    api = apiFalsa();
    base = await api.abrir();
  });
  afterEach(() => api.cerrar());

  const credenciales = { clientId: 'app-1', clientSecret: 's3creto' };

  it('ML-04 obtiene el token y pagina la búsqueda de a 50 hasta el total', async () => {
    const vistos = [];
    const n = await descargarMl('https://listado.mercadolibre.com.ar/heladera', { apiBase: base, credenciales, demoraMs: 0, alProducto: (p) => vistos.push(p) });
    expect(n).toBe(120);
    expect(new Set(vistos.map((p) => p.sku)).size).toBe(120);
    const busquedas = api.pedidos.filter((p) => p.ruta.startsWith('/sites/MLA/search'));
    expect(busquedas.map((p) => new URL(p.ruta, 'http://x').searchParams.get('offset'))).toEqual(['0', '50', '100']);
    expect(busquedas.every((p) => p.auth === 'Bearer TOKEN-OK' && new URL(p.ruta, 'http://x').searchParams.get('q') === 'heladera')).toBe(true);
    expect(api.pedidos.filter((p) => p.ruta === '/oauth/token')).toHaveLength(1);
  });

  it('ML-05 respeta max y pide solo lo necesario', async () => {
    const vistos = [];
    await descargarMl('https://listado.mercadolibre.com.ar/heladera', { apiBase: base, credenciales, demoraMs: 0, max: 7, alProducto: (p) => vistos.push(p) });
    expect(vistos).toHaveLength(7);
    expect(api.pedidos.filter((p) => p.ruta.startsWith('/sites/MLA/search'))).toHaveLength(1);
  });

  it('ML-06 portada sin búsqueda: recorre las categorías del sitio', async () => {
    const vistos = [];
    await descargarMl('https://www.mercadolibre.com.ar/', { apiBase: base, credenciales, demoraMs: 0, alProducto: (p) => vistos.push(p) });
    expect(vistos).toHaveLength(120);
    expect(api.pedidos.some((p) => p.ruta === '/sites/MLA/categories')).toBe(true);
  });

  it('ML-07 sin credenciales: error claro, sin pedidos a la API', async () => {
    await expect(descargarMl('https://www.mercadolibre.com.ar/', { apiBase: base, credenciales: null })).rejects.toThrow(/ML_CLIENT_ID/);
    expect(api.pedidos).toHaveLength(0);
  });

  it('ML-08 credenciales inválidas: error claro y sin filtrar el secreto', async () => {
    const secreto = 'Zx9-secreto-invalido-7731';
    const err = await descargarMl('https://www.mercadolibre.com.ar/', { apiBase: base, credenciales: { clientId: 'app-1', clientSecret: secreto } }).catch((e) => e);
    expect(err.message).toMatch(/rechaz.*credenciales/i);
    expect(err.message).not.toContain(secreto);
  });

  it('ML-09 el orquestador elige mercadolibre por dominio y guarda en SQLite', async () => {
    const db = abrirDb(':memory:');
    try {
      const r = await scrapearTienda('https://listado.mercadolibre.com.ar/heladera', { db, demoraMs: 0, max: 10, mercadolibre: { apiBase: base, credenciales } });
      expect(r).toMatchObject({ metodo: 'mercadolibre', productos: 10, estado: 'ok' });
      expect(db.listarProductos('https://listado.mercadolibre.com.ar')[0].moneda).toBe('ARS');
    } finally {
      db.cerrar();
    }
  });
});
