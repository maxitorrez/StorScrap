// Servidor web de StorScrap: sirve la interfaz y transmite la vista previa por SSE.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { PLANES } from './planes.js';
import { validarUrlPublica } from './red.js';
import { scrapearTienda } from './scraper.js';
import { paraCliente, VISTA_PREVIA } from './vista-previa.js';

const PUBLICO = resolve(import.meta.dirname, '..', 'public');
const MAX_SIMULTANEAS = 3;

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

const SEGURIDAD = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'content-security-policy':
    "default-src 'self'; img-src * data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

function responder(res, estado, cuerpo, tipo = 'text/plain; charset=utf-8') {
  res.writeHead(estado, { ...SEGURIDAD, 'content-type': tipo });
  res.end(cuerpo);
}

/** Resuelve una ruta pública sin permitir salir de /public. Devuelve null si es sospechosa. */
function rutaEstatica(pathname) {
  let decodificada;
  try {
    decodificada = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decodificada.includes('\0') || decodificada.includes('\\') || decodificada.split('/').some((s) => s === '..' || s.startsWith('...'))) return null;
  const ruta = resolve(PUBLICO, '.' + (decodificada === '/' ? '/index.html' : decodificada));
  return ruta.startsWith(PUBLICO + sep) ? ruta : null;
}

async function servirEstatico(res, pathname) {
  const ruta = rutaEstatica(pathname);
  const tipo = ruta && TIPOS[extname(ruta)];
  if (!tipo) return responder(res, 404, 'No encontrado');
  try {
    const contenido = await readFile(ruta);
    res.writeHead(200, { ...SEGURIDAD, 'content-type': tipo, 'cache-control': 'no-cache' });
    res.end(contenido);
  } catch {
    responder(res, 404, 'No encontrado');
  }
}

/** Traduce el registro técnico del scraper a mensajes para el cliente; el resto se descarta. */
export function mensajeParaCliente(linea) {
  const t = String(linea).trim();
  let m;
  if ((m = /^(\d+) páginas de producto candidatas$/.exec(t))) return `Encontramos ${m[1]} páginas de producto. Leyéndolas…`;
  if ((m = /^página (\d+) · (\d+) productos$/.exec(t))) return `Catálogo: página ${m[1]} leída (${m[2]} productos).`;
  if ((m = /^✓ (\S+)$/.exec(t))) {
    try {
      return `Producto leído: ${decodeURIComponent(new URL(m[1]).pathname)}`;
    } catch {
      return null;
    }
  }
  return null;
}

export function crearServidor({ db, demoraMs = 1000, permitirRedLocal = false, lookup } = {}) {
  let activas = 0;

  async function transmitirScrape(req, res, url) {
    res.writeHead(200, { ...SEGURIDAD, 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', connection: 'keep-alive' });
    const enviar = (evento, datos) => {
      if (!res.writableEnded) res.write(`event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`);
    };

    let destino;
    try {
      destino = await validarUrlPublica(url.searchParams.get('url'), { permitirRedLocal, lookup });
    } catch (e) {
      enviar('fallo', { mensaje: e.message });
      return res.end();
    }
    if (activas >= MAX_SIMULTANEAS) {
      enviar('fallo', { mensaje: 'El servidor está ocupado. Intente de nuevo en unos minutos.' });
      return res.end();
    }

    const control = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) control.abort();
    });
    activas++;
    let iniciado = false;
    try {
      const r = await scrapearTienda(destino, {
        db,
        demoraMs,
        max: VISTA_PREVIA.maxProductos,
        navegador: url.searchParams.get('navegador') === '1',
        senal: control.signal,
        validarDestino: (u) => validarUrlPublica(u, { permitirRedLocal, lookup }),
        alInicio: (d) => {
          iniciado = true;
          enviar('inicio', d);
        },
        alProducto: (p, i) => enviar('producto', paraCliente(p, i)),
        log: (m) => {
          const mensaje = iniciado && mensajeParaCliente(m);
          if (mensaje) enviar('progreso', { mensaje });
        },
      });
      const primerError = db.listarErrores(r.corrida)[0]?.mensaje;
      enviar('fin', {
        productos: r.productos,
        visibles: Math.min(r.productos, VISTA_PREVIA.visibles),
        limiteAlcanzado: r.productos >= VISTA_PREVIA.maxProductos,
        bloqueada: r.bloqueada,
        estado: r.estado,
        metodo: r.metodo,
        mensaje: r.productos === 0 ? (primerError ?? 'No se encontraron productos en esa dirección.') : null,
      });
    } catch (e) {
      enviar('fallo', { mensaje: e.message });
    } finally {
      activas--;
      res.end();
    }
  }

  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return responder(res, 405, 'Método no permitido');
      if (url.pathname === '/api/planes') return responder(res, 200, JSON.stringify({ planes: PLANES, vistaPrevia: VISTA_PREVIA }), TIPOS['.json']);
      if (url.pathname === '/api/scrape') return await transmitirScrape(req, res, url);
      return await servirEstatico(res, url.pathname);
    } catch (e) {
      if (!res.headersSent) responder(res, 500, 'Error interno');
      else res.end();
      console.error(e);
    }
  });
}
