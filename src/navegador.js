// Descarga de páginas con Chromium (Playwright) para tiendas que arman el contenido con JavaScript.

import { verificarBloqueo } from './util.js';

const MAX_JSON_BYTES = 5 * 1024 * 1024;
// Encabezados del pedido original que el servicio puede necesitar al repetirlo (las cookies las pone el contexto).
const RE_ENCABEZADO_REUTILIZABLE = /^(accept|accept-language|content-type|authorization|referer|x-[\w-]+)$/i;

function encabezadosReutilizables(todos) {
  return Object.fromEntries(Object.entries(todos).filter(([k]) => RE_ENCABEZADO_REUTILIZABLE.test(k)));
}

export async function crearNavegador({ agente, timeoutMs = 30_000, permitido } = {}) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  const contexto = await browser.newContext({ userAgent: agente });
  // No se descargan imágenes, fuentes ni video: solo interesa el HTML resultante.
  // Con `permitido`, tampoco se piden rutas que robots.txt prohíbe (la página puede intentarlo por su cuenta).
  await contexto.route('**/*', (ruta) => {
    const pedido = ruta.request();
    if (['image', 'font', 'media'].includes(pedido.resourceType())) return ruta.abort();
    if (permitido && pedido.resourceType() !== 'document' && !permitido(pedido.url())) return ruta.abort('blockedbyclient');
    return ruta.continue();
  });

  async function abrir(pagina, url) {
    const respuesta = await pagina.goto(url, { waitUntil: 'load', timeout: timeoutMs });
    verificarBloqueo(url, pagina.url(), respuesta?.status());
    if (respuesta && respuesta.status() >= 400) throw new Error(`HTTP ${respuesta.status()}`);
  }

  return {
    async obtenerHtml(url) {
      const pagina = await contexto.newPage();
      try {
        await abrir(pagina, url);
        return await pagina.content();
      } finally {
        await pagina.close();
      }
    },

    /**
     * Abre la página y devuelve las respuestas JSON que pidió por XHR/fetch (lo mismo que muestra
     * la pestaña Red de la consola del navegador).
     */
    async capturarApis(url) {
      const pagina = await contexto.newPage();
      const capturas = [];
      const pendientes = [];
      pagina.on('response', (resp) => {
        const req = resp.request();
        if (!['xhr', 'fetch'].includes(req.resourceType())) return;
        if (!/json/i.test(resp.headers()['content-type'] ?? '')) return;
        pendientes.push(
          (async () => {
            try {
              const cuerpo = await resp.body();
              if (cuerpo.length > MAX_JSON_BYTES) return;
              capturas.push({
                url: req.url(),
                metodo: req.method(),
                cuerpoPedido: req.postData() ?? null,
                encabezados: encabezadosReutilizables(await req.allHeaders()),
                estado: resp.status(),
                json: JSON.parse(cuerpo.toString('utf8')),
              });
            } catch {
              // cuerpo ilegible o JSON inválido: se ignora
            }
          })(),
        );
      });
      try {
        await abrir(pagina, url);
        await pagina.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
        // Muchas tiendas cargan productos al desplazarse (scroll infinito / lazy load).
        await pagina.evaluate(() => window.scrollTo(0, document.body.scrollHeight)).catch(() => {});
        await pagina.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
        for (let n = 0; n !== pendientes.length; ) {
          n = pendientes.length;
          await Promise.all(pendientes);
        }
        return capturas;
      } finally {
        await pagina.close();
      }
    },

    /** Repite un pedido capturado (con las cookies de la sesión del navegador) y devuelve el JSON. */
    async pedir({ url, metodo = 'GET', cuerpoPedido = null, encabezados = {} }) {
      const r = await contexto.request.fetch(url, {
        method: metodo,
        headers: { ...encabezados, 'user-agent': agente },
        data: cuerpoPedido ?? undefined,
        timeout: timeoutMs,
        failOnStatusCode: false,
      });
      verificarBloqueo(url, r.url(), r.status());
      if (!r.ok()) throw new Error(`HTTP ${r.status()}`);
      const cuerpo = await r.body();
      if (cuerpo.length > MAX_JSON_BYTES) throw new Error('Respuesta demasiado grande');
      return JSON.parse(cuerpo.toString('utf8'));
    },

    cerrar: () => browser.close(),
  };
}
