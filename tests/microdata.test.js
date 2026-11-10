// Microdata schema.org (itemscope/itemprop): fichas sin JSON-LD (Mexx, Magento/Maxiconsumo).
import { describe, it, expect } from 'vitest';
import { extraerMicrodata } from '../src/microdata.js';
import { extraerProductos } from '../src/jsonld.js';

const URL_FICHA = 'https://tienda.test/productos-rubro/monitores/49817-monitor.html';

// Forma real de Mexx (2026-11-06): marca y oferta como ítems anidados, todo en <meta>/<link>.
const MEXX = `<html><body>
<div itemscope itemtype="http://schema.org/Product">
  <div itemprop="brand" itemtype="https://schema.org/Brand" itemscope>
    <meta itemprop="name" content="LG" />
  </div>
  <meta itemprop="name" content='Monitor Led 19" LG Hd'>
  <meta itemprop="description" content="Monitor &amp; más">
  <meta itemprop="productID" content="56951">
  <meta itemprop="url" content="${URL_FICHA}">
  <meta itemprop="image" content="https://img.test/1.jpeg">
  <meta itemprop="image" content="/img/2.jpeg">
  <div itemprop="offers" itemscope itemtype="http://schema.org/Offer">
    <link itemprop="availability" content="InStock">
    <meta itemprop="price" content="116019.00">
    <meta itemprop="priceCurrency" content="ARS">
  </div>
  <meta itemprop="category" content=" Monitores">
</div>
<div itemscope itemtype="http://schema.org/Organization"><meta itemprop="name" content="Mexx"></div>
</body></html>`;

// Forma real de Magento Luma: itemscope en <body>, nombre y SKU como texto de elementos.
const MAGENTO = `<html><body data-container="body" itemtype="http://schema.org/Product" itemscope="itemscope">
<h1 class="page-title"><span class="base" data-ui-id="page-title-wrapper" itemprop="name">ARROZ MAROLIO DOBLE 500 GR</span></h1>
<div class="price-box"><meta itemprop="price" content="659.897701" /><meta itemprop="priceCurrency" content="ARS" /></div>
<div class="product attribute sku"><div class="value"  itemprop="sku">19002</div></div>
<img itemprop="image" src="/media/arroz.jpg" alt="">
</body></html>`;

describe('extraerMicrodata', () => {
  it('MD-01 producto con marca y oferta anidadas (no confunde el nombre de la marca)', () => {
    const [p] = extraerMicrodata(MEXX, URL_FICHA);
    expect(p).toMatchObject({
      url: URL_FICHA,
      nombre: 'Monitor Led 19" LG Hd',
      sku: '56951',
      marca: 'LG',
      descripcion: 'Monitor & más',
      categoria: 'Monitores',
      precio: 116019,
      moneda: 'ARS',
      disponibilidad: 'en_stock',
      imagenes: ['https://img.test/1.jpeg', 'https://tienda.test/img/2.jpeg'],
      variantes: [],
    });
  });

  it('MD-02 solo devuelve ítems Product (ignora Organization)', () => {
    expect(extraerMicrodata(MEXX, URL_FICHA)).toHaveLength(1);
  });

  it('MD-03 Magento: itemscope en <body>, texto de elementos, precio con muchos decimales', () => {
    const [p] = extraerMicrodata(MAGENTO, 'https://maxi.test/arroz-19002.html');
    expect(p).toMatchObject({ nombre: 'ARROZ MAROLIO DOBLE 500 GR', sku: '19002', precio: 659.9, moneda: 'ARS', url: 'https://maxi.test/arroz-19002.html' });
    expect(p.imagenes).toEqual(['https://maxi.test/media/arroz.jpg']);
  });

  it('MD-04 sin microdata, HTML roto o Product sin nombre → []', () => {
    expect(extraerMicrodata('<html><body>hola</body></html>', URL_FICHA)).toEqual([]);
    expect(extraerMicrodata('<div itemscope itemtype="https://schema.org/Product"><meta itemprop="price" content="1"></div>', URL_FICHA)).toEqual([]);
    expect(extraerMicrodata('<div itemscope itemtype="https://schema.org/Product"><span itemprop="name">X', URL_FICHA)).toHaveLength(1);
    expect(extraerMicrodata(null, URL_FICHA)).toEqual([]);
  });
});

describe('extraerProductos (JSON-LD con respaldo de microdata)', () => {
  it('MD-05 usa microdata cuando no hay JSON-LD; si hay JSON-LD, manda JSON-LD', () => {
    expect(extraerProductos(MEXX, URL_FICHA).map((p) => p.nombre)).toEqual(['Monitor Led 19" LG Hd']);
    const conLd = `${MEXX}<script type="application/ld+json">{"@type":"Product","name":"Desde LD","offers":{"price":"5"}}</script>`;
    expect(extraerProductos(conLd, URL_FICHA).map((p) => p.nombre)).toEqual(['Desde LD']);
  });
});
