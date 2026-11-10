import { describe, it, expect } from 'vitest';
import { parsearRobots } from '../src/robots.js';

const ROBOTS = `
# comentario
User-agent: *
Disallow: /checkout
Disallow: /cuenta/
Allow: /cuenta/publico
Crawl-delay: 2
Sitemap: https://tienda.test/sitemap.xml

User-agent: OtroBot
Disallow: /
`;

describe('parsearRobots', () => {
  const r = parsearRobots(ROBOTS, 'StorScrap');

  it('RB-01 permite rutas no bloqueadas', () => {
    expect(r.permitido('/p/remera')).toBe(true);
    expect(r.permitido('/')).toBe(true);
  });

  it('RB-02 bloquea por prefijo', () => {
    expect(r.permitido('/checkout')).toBe(false);
    expect(r.permitido('/checkout/paso2')).toBe(false);
    expect(r.permitido('/cuenta/datos')).toBe(false);
  });

  it('RB-03 Allow más específico gana sobre Disallow', () => {
    expect(r.permitido('/cuenta/publico/x')).toBe(true);
  });

  it('RB-04 lee Crawl-delay y Sitemap', () => {
    expect(r.crawlDelay).toBe(2);
    expect(r.sitemaps).toEqual(['https://tienda.test/sitemap.xml']);
  });

  it('RB-05 el grupo específico del agente reemplaza al comodín', () => {
    const otro = parsearRobots(ROBOTS, 'OtroBot/1.0');
    expect(otro.permitido('/p/remera')).toBe(false);
  });

  it('RB-06 robots vacío o ausente permite todo', () => {
    expect(parsearRobots('', 'StorScrap').permitido('/checkout')).toBe(true);
    expect(parsearRobots(null, 'StorScrap').permitido('/x')).toBe(true);
  });

  it('RB-07 Disallow vacío no bloquea nada', () => {
    expect(parsearRobots('User-agent: *\nDisallow:', 'StorScrap').permitido('/x')).toBe(true);
  });

  it('RB-08 soporta comodín * y ancla $', () => {
    const c = parsearRobots('User-agent: *\nDisallow: /*?orden=\nDisallow: /*.pdf$', 'StorScrap');
    expect(c.permitido('/categoria?orden=precio')).toBe(false);
    expect(c.permitido('/catalogo.pdf')).toBe(false);
    expect(c.permitido('/catalogo.pdf?v=1')).toBe(true);
    expect(c.permitido('/categoria')).toBe(true);
  });

  it('RB-09 tolera CRLF y mayúsculas en las directivas', () => {
    const c = parsearRobots('USER-AGENT: *\r\nDISALLOW: /privado\r\n', 'StorScrap');
    expect(c.permitido('/privado')).toBe(false);
  });
});
