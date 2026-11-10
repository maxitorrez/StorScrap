// E2E de la interfaz: Chromium real contra el servidor web y una tienda Shopify falsa.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium } from 'playwright';
import { crearServidor } from '../src/servidor.js';
import { abrirDb } from '../src/db.js';
import { levantarTienda, rutasShopify, rutasTiendaBloqueada } from './tienda-falsa.js';

const CAPTURAS = process.env.STORSCRAP_CAPTURAS; // carpeta opcional para capturas de revisión visual

describe('UI web', () => {
  let tienda;
  let bloqueada;
  let servidor;
  let db;
  let base;
  let navegador;
  let pagina;

  beforeAll(async () => {
    tienda = await levantarTienda(rutasShopify(40, 25));
    bloqueada = await levantarTienda(rutasTiendaBloqueada());
    db = abrirDb(':memory:');
    servidor = crearServidor({ db, demoraMs: 0, permitirRedLocal: true });
    await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${servidor.address().port}`;
    navegador = await chromium.launch();
    pagina = await navegador.newPage({ viewport: { width: 1280, height: 900 } });
  }, 30_000);

  afterAll(async () => {
    await navegador?.close();
    await new Promise((ok) => servidor.close(ok));
    db.cerrar();
    await tienda.cerrar();
    await bloqueada.cerrar();
  });

  it('UI-01 el campo de URL está rotulado, con ejemplo y ayuda', async () => {
    await pagina.goto(base);
    const campo = pagina.getByLabel('Dirección (URL) de la tienda o de una categoría');
    await expect(campo.isVisible()).resolves.toBe(true);
    expect(await campo.getAttribute('placeholder')).toMatch(/^https:\/\//);
    expect(await pagina.locator('#ayuda-url').textContent()).toMatch(/Copiá la dirección/);
    await pagina.getByRole('button', { name: /Una categoría/ }).click();
    expect(await campo.inputValue()).toBe('https://www.tienda.com/collections/remeras');
    if (CAPTURAS) await pagina.screenshot({ path: `${CAPTURAS}/1-inicio.png`, fullPage: true });
  });

  it('UI-02 URL vacía o inválida muestra un error comprensible', async () => {
    await pagina.goto(base);
    await pagina.getByRole('button', { name: 'Extraer catálogo' }).click();
    expect(await pagina.locator('#error-url').textContent()).toMatch(/Pegá la dirección/);
    await pagina.locator('#url-tienda').fill('ftp://algo.com');
    await pagina.getByRole('button', { name: 'Extraer catálogo' }).click();
    await pagina.waitForFunction(() => /http/.test(document.querySelector('#error-url').textContent));
    expect(await pagina.locator('#error-url').isVisible()).toBe(true);
  });

  it('UI-03 durante la extracción: cargador visible e imágenes difuminadas que van apareciendo', async () => {
    await pagina.goto(base);
    await pagina.locator('#url-tienda').fill(tienda.base);
    await pagina.getByRole('button', { name: 'Extraer catálogo' }).click();
    await pagina.waitForSelector('.galeria__item img');
    expect(await pagina.locator('#cargando').isVisible()).toBe(true);
    expect(await pagina.locator('.cargando__anillo').evaluate((n) => getComputedStyle(n).animationName)).toBe('girar');
    const parcial = await pagina.locator('.galeria__item').count();
    expect(parcial).toBeLessThan(24); // todavía cargando: se revelan de a uno
    expect(await pagina.locator('.galeria__item img').first().evaluate((n) => getComputedStyle(n).filter)).toMatch(/blur\(7px\)/);
    expect(await pagina.getByRole('button', { name: 'Extrayendo…' }).isDisabled()).toBe(true);
    if (CAPTURAS) await pagina.screenshot({ path: `${CAPTURAS}/2-cargando.png`, fullPage: true });
  });

  it('UI-04 al terminar: lista parcial (6 visibles, resto bloqueado) y llamado a membresía', async () => {
    await pagina.waitForSelector('#resultados:not([hidden])', { timeout: 20_000 });
    expect(await pagina.locator('.galeria__item').count()).toBe(24);
    expect(await pagina.locator('.fila-producto:not(.bloqueada)').count()).toBe(6);
    // Diseño: 6 filas difuminadas bajo el muro; el muro informa cuántas más hay (18 - 6 = 12 ocultas además).
    expect(await pagina.locator('.fila-producto.bloqueada').count()).toBe(6);
    expect(await pagina.locator('#muro-texto').textContent()).toMatch(/18 productos más/);
    expect(await pagina.locator('.fila-producto:not(.bloqueada)').first().textContent()).toMatch(/Prod 1.*\$/);
    // Las filas bloqueadas no contienen precios reales: el servidor no los envió.
    expect(await pagina.locator('.fila-producto.bloqueada').first().textContent()).not.toMatch(/\d/);
    expect(await pagina.locator('.fila-producto.bloqueada td').first().evaluate((n) => getComputedStyle(n).filter)).toMatch(/blur/);
    expect(await pagina.locator('#resumen').textContent()).toMatch(/Mostramos 6/);
    expect(await pagina.locator('#muro').isVisible()).toBe(true);
    expect(await pagina.locator('.cargando').getAttribute('class')).toMatch(/terminado/);
    if (CAPTURAS) await pagina.screenshot({ path: `${CAPTURAS}/3-resultados.png`, fullPage: true });
  });

  it('UI-05 popup de membresías: 15/100, 50/500, 100/1200; se cierra con Esc', async () => {
    await pagina.locator('#muro').getByRole('button', { name: 'Ver membresías' }).click();
    const modal = pagina.locator('#modal-planes');
    await expect(modal.isVisible()).resolves.toBe(true);
    const planes = await pagina.locator('.plan').evaluateAll((ns) =>
      ns.map((n) => ({ monto: n.querySelector('.plan__monto').textContent, limite: n.querySelector('.plan__limite').textContent })),
    );
    expect(planes).toEqual([
      { monto: '$15', limite: 'Hasta 100 productos' },
      { monto: '$50', limite: 'Hasta 500 productos' },
      { monto: '$100', limite: 'Hasta 1.200 productos' },
    ]);
    expect(await pagina.locator('.plan--destacado .plan__nombre').textContent()).toBe('Profesional');
    await pagina.getByRole('button', { name: 'Elegir Profesional' }).click();
    expect(await pagina.locator('#aviso-pago').textContent()).toMatch(/Profesional.*500/);
    if (CAPTURAS) await pagina.screenshot({ path: `${CAPTURAS}/4-membresias.png` });
    await pagina.keyboard.press('Escape');
    await pagina.waitForFunction(() => !document.querySelector('#modal-planes').open);
  });

  it('UI-06 tienda bloqueada: mensaje claro, sin resultados', async () => {
    await pagina.goto(base);
    await pagina.locator('#url-tienda').fill(bloqueada.base);
    await pagina.getByRole('button', { name: 'Extraer catálogo' }).click();
    await pagina.waitForSelector('#error-url:not([hidden])', { timeout: 15_000 });
    expect(await pagina.locator('#error-url').textContent()).toMatch(/bloquea el acceso automatizado/);
    expect(await pagina.locator('#resultados').isHidden()).toBe(true);
    expect(await pagina.getByRole('button', { name: 'Extraer catálogo' }).isEnabled()).toBe(true);
  });

  it('UI-07 a ancho de teléfono no hay scroll horizontal', async () => {
    const movil = await navegador.newPage({ viewport: { width: 375, height: 800 } });
    try {
      await movil.goto(base);
      const desborde = await movil.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(desborde).toBeLessThanOrEqual(0);
      if (CAPTURAS) await movil.screenshot({ path: `${CAPTURAS}/5-movil.png`, fullPage: true });
    } finally {
      await movil.close();
    }
  });

  it('UI-08 un nombre de producto con HTML se muestra como texto (sin inyección)', async () => {
    const tiendaXss = await levantarTienda({
      dinamica: (url) =>
        url.pathname === '/products.json'
          ? {
              tipo: 'application/json',
              cuerpo: JSON.stringify({
                products: url.searchParams.get('page') === '1'
                  ? [{ id: 1, title: '<img src=x onerror="window.__xss=1">Malo', handle: 'malo', images: [], variants: [{ price: '1', available: true }] }]
                  : [],
              }),
            }
          : null,
    });
    try {
      await pagina.goto(base);
      await pagina.locator('#url-tienda').fill(tiendaXss.base);
      await pagina.getByRole('button', { name: 'Extraer catálogo' }).click();
      await pagina.waitForSelector('#resultados:not([hidden])', { timeout: 15_000 });
      expect(await pagina.evaluate(() => window.__xss)).toBeUndefined();
      expect(await pagina.locator('.producto__nombre').first().textContent()).toBe('<img src=x onerror="window.__xss=1">Malo');
    } finally {
      await tiendaXss.cerrar();
    }
  });
});
