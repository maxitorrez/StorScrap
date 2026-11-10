import { describe, it, expect } from 'vitest';
import { parsearSitemap, pareceProducto } from '../src/sitemap.js';

describe('parsearSitemap', () => {
  it('SM-01 urlset devuelve las urls', () => {
    const xml = `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://tienda.test/p/a</loc></url>
      <url><loc> https://tienda.test/p/b </loc><lastmod>2026-01-01</lastmod></url>
    </urlset>`;
    expect(parsearSitemap(xml)).toEqual({ urls: ['https://tienda.test/p/a', 'https://tienda.test/p/b'], sitemaps: [] });
  });

  it('SM-02 sitemapindex devuelve sitemaps hijos', () => {
    const xml = `<sitemapindex><sitemap><loc>https://tienda.test/sitemap-productos.xml</loc></sitemap></sitemapindex>`;
    expect(parsearSitemap(xml)).toEqual({ urls: [], sitemaps: ['https://tienda.test/sitemap-productos.xml'] });
  });

  it('SM-03 decodifica entidades y CDATA', () => {
    const xml = `<urlset><url><loc>https://tienda.test/p?a=1&amp;b=2</loc></url><url><loc><![CDATA[https://tienda.test/p/c]]></loc></url></urlset>`;
    expect(parsearSitemap(xml).urls).toEqual(['https://tienda.test/p?a=1&b=2', 'https://tienda.test/p/c']);
  });

  it('SM-04 contenido vacío o inválido no rompe', () => {
    expect(parsearSitemap('')).toEqual({ urls: [], sitemaps: [] });
    expect(parsearSitemap('<html>no</html>')).toEqual({ urls: [], sitemaps: [] });
    expect(parsearSitemap(null)).toEqual({ urls: [], sitemaps: [] });
  });
});

describe('pareceProducto', () => {
  it.each([
    ['https://t.test/products/remera', true],
    ['https://t.test/producto/remera', true],
    ['https://t.test/productos/remera', true],
    ['https://t.test/p/remera', true],
    ['https://t.test/remera-azul-123456789-p', false],
    ['https://t.test/leche-entera-1l-720720/p', true], // VTEX
    ['https://t.test/leche-entera-1l-720720/p/', true],
    ['https://t.test/lacteos/p', true],
    ['https://t.test/p', false],
    ['https://t.test/zuecos-crocs-duet/CRSC208774-C001.html', true], // Salesforce Commerce Cloud
    ['https://t.test/acciones-ambientales/puntos-limpios.html', false],
    ['https://t.test/atomo-ecommerce/arroz/14337-arroz-l-fino-noble-500-grs--7790203000282.html', true], // PrestaShop
    ['https://t.test/productos-rubro/monitores/49817-monitor-led-19-lg.html', true],
    ['https://t.test/sucursal_moreno/almacen/arroz/arroz-marolio-doble-500-gr-19002.html', true], // Magento
    ['https://t.test/sucursal_moreno/almacen/arroz.html', false],
    ['https://t.test/atomo-ecommerce/3-almacen', false],
    ['https://t.test/promo-2026.html', false],
    ['https://t.test/ar/soporte/producto/lg-19M38A-B.ASJ', false], // páginas de soporte (LG)
    ['https://t.test/support/product/x-100', false],
    ['https://t.test/manuales/producto/x', false],
    ['https://t.test/sitios/cdigi/productos/pijama-hombre/_/R-00576513-00576513-200', true],
    ['https://t.test/blog/nota', false],
    ['https://t.test/', false],
  ])('%s → %s', (url, esperado) => {
    expect(pareceProducto(url)).toBe(esperado);
  });

  it('acepta un patrón propio', () => {
    expect(pareceProducto('https://t.test/item-55', /item-\d+/)).toBe(true);
    expect(pareceProducto('https://t.test/products/x', /item-\d+/)).toBe(false);
  });
});
