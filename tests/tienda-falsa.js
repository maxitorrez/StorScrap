// Servidor HTTP local que simula tiendas para las pruebas de integración y E2E.
import { createServer } from 'node:http';

const ld = (obj) => `<script type="application/ld+json">${JSON.stringify(obj)}</script>`;
const pagina = (cabeza, cuerpo = '') => `<!doctype html><html><head><title>t</title>${cabeza}</head><body>${cuerpo}</body></html>`;
const producto = (nombre, precio, extra = {}) => ({
  '@context': 'https://schema.org',
  '@type': 'Product',
  name: nombre,
  sku: nombre.toUpperCase().replace(/\s+/g, '-'),
  image: '/img/' + nombre.replace(/\s+/g, '-') + '.jpg',
  offers: { '@type': 'Offer', price: String(precio), priceCurrency: 'ARS', availability: 'https://schema.org/InStock' },
  ...extra,
});

/** Tienda genérica con robots.txt, sitemap índice y páginas con JSON-LD. */
export function rutasTiendaGenerica() {
  return {
    '/robots.txt': { tipo: 'text/plain', cuerpo: 'User-agent: *\nDisallow: /p/secreto\nSitemap: {BASE}/sitemap.xml\n' },
    '/sitemap.xml': {
      tipo: 'application/xml',
      cuerpo: '<?xml version="1.0"?><sitemapindex><sitemap><loc>{BASE}/sitemap-productos.xml</loc></sitemap><sitemap><loc>{BASE}/sitemap-blog.xml</loc></sitemap></sitemapindex>',
    },
    '/sitemap-productos.xml': {
      tipo: 'application/xml',
      cuerpo: `<urlset>${['/p/remera', '/p/gorra', '/p/zapatilla', '/p/secreto', '/p/rota', '/p/sin-datos', '/p/dinamico']
        .map((r) => `<url><loc>{BASE}${r}</loc></url>`)
        .join('')}</urlset>`,
    },
    '/sitemap-blog.xml': { tipo: 'application/xml', cuerpo: '<urlset><url><loc>{BASE}/blog/nota</loc></url></urlset>' },
    '/p/remera': { cuerpo: pagina(ld(producto('Remera', 1000))) },
    '/p/gorra': { cuerpo: pagina(ld(producto('Gorra', '1.500,50'))) },
    '/p/zapatilla': {
      cuerpo: pagina(
        ld({
          '@type': 'ProductGroup',
          name: 'Zapatilla',
          productGroupID: 'ZAP',
          hasVariant: [
            { '@type': 'Product', sku: 'ZAP-40', name: 'Zapatilla 40', offers: { price: '9000', priceCurrency: 'ARS', availability: 'OutOfStock' } },
            { '@type': 'Product', sku: 'ZAP-41', name: 'Zapatilla 41', offers: { price: '9500', priceCurrency: 'ARS', availability: 'InStock' } },
          ],
        }),
      ),
    },
    '/p/secreto': { cuerpo: pagina(ld(producto('Secreto', 1))) },
    '/p/sin-datos': { cuerpo: pagina('', '<h1>Página sin JSON-LD</h1>') },
    // El JSON-LD solo aparece después de ejecutar JavaScript: requiere navegador.
    '/p/dinamico': {
      cuerpo: pagina(
        `<script>document.addEventListener('DOMContentLoaded',()=>{const s=document.createElement('script');s.type='application/ld+json';s.textContent=${JSON.stringify(
          JSON.stringify(producto('Dinamico', 777)),
        )};document.head.appendChild(s);});</script>`,
      ),
    },
    '/blog/nota': { cuerpo: pagina('', 'blog') },
  };
}

/** Tienda sin sitemap: los productos se descubren por los enlaces de la página dada. */
export function rutasTiendaSinSitemap() {
  return {
    '/catalogo': {
      cuerpo: pagina('', '<a href="/producto/uno">1</a><a href="producto/dos">2</a><a href="/contacto">c</a><a href="https://otro.test/producto/x">x</a>'),
    },
    '/producto/uno': { cuerpo: pagina(ld(producto('Uno', 10))) },
    // "producto/dos" relativo a /catalogo (sin barra final) resuelve a /producto/dos (RFC 3986)
    '/producto/dos': { cuerpo: pagina(ld(producto('Dos', 20))) },
  };
}

/** Tienda con anti-bot: todo redirige a una página de verificación (como Shopee). */
export function rutasTiendaBloqueada() {
  return {
    dinamica(url) {
      if (url.pathname === '/verify/traffic/error') return { cuerpo: pagina('', 'Página no disponible') };
      return { redireccion: '/verify/traffic/error' };
    },
  };
}

/** Tienda que responde 403 a todo. */
export function rutasTienda403() {
  return { dinamica: () => ({ estado: 403, cuerpo: 'Forbidden' }) };
}

/**
 * Tienda SPA: el HTML no trae datos; el JavaScript los pide a servicios propios.
 * GET /api/productos?page=N&limit=2 (5 productos) · POST /api/buscar {pagina, porPagina} · GET /api/config (ruido).
 * Con `bloquearApi` el servicio de productos responde 429 a partir de la página 2.
 */
export function rutasTiendaSpa({ bloquearApi = false, robots = 'User-agent: *\nDisallow:\n' } = {}) {
  const todos = Array.from({ length: 5 }, (_, i) => ({
    id: i + 1,
    title: `Item ${i + 1}`,
    price: { amount: (i + 1) * 100, currency: 'USD' },
    images: [`/img/${i + 1}.jpg`],
    slug: `item-${i + 1}`,
    url: `/item/${i + 1}`,
    inStock: i !== 4,
  }));
  const html = pagina(
    '',
    `<div id="app">Cargando…</div><script>
      fetch('/api/config').then(r => r.json());
      fetch('/api/productos?page=1&limit=2').then(r => r.json()).then(d => {
        document.getElementById('app').textContent = d.data.items.map(p => p.title).join(', ');
      });
      fetch('/api/buscar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ q: '', pagina: 1, porPagina: 2 }) });
    </script>`,
  );
  return {
    dinamica(url, req) {
      if (url.pathname === '/robots.txt') return { tipo: 'text/plain', cuerpo: robots };
      if (url.pathname === '/') return { cuerpo: html };
      if (url.pathname === '/api/config') return { tipo: 'application/json', cuerpo: JSON.stringify({ moneda: 'USD', idioma: 'es' }) };
      if (url.pathname === '/api/productos') {
        const page = Number(url.searchParams.get('page') ?? 1);
        const limit = Number(url.searchParams.get('limit') ?? 2);
        if (bloquearApi && page > 1) return { estado: 429, tipo: 'application/json', cuerpo: '{"error":"too many"}' };
        return { tipo: 'application/json', cuerpo: JSON.stringify({ data: { items: todos.slice((page - 1) * limit, page * limit), total: todos.length } }) };
      }
      if (url.pathname === '/api/buscar' && req?.method === 'POST') {
        const { pagina: p = 1, porPagina = 2 } = req.cuerpoJson ?? {};
        return { tipo: 'application/json', cuerpo: JSON.stringify({ resultados: todos.slice((p - 1) * porPagina, p * porPagina).map((x) => ({ nombre: x.title, precio: x.price.amount })) }) };
      }
      return null;
    },
  };
}

/**
 * Tienda VTEX: /api/catalog_system/pub/products/search con _from/_to (máx. 50 por pedido),
 * encabezado `resources: a-b/total`, tope de resultados por búsqueda y árbol de categorías.
 */
export function rutasVtex(total, { tope = 2500, categorias = 0, robots = 'User-agent: *\nDisallow: /checkout\n' } = {}) {
  const todos = Array.from({ length: total }, (_, i) => ({
    productId: String(i + 1),
    productName: `Producto ${i + 1}`,
    brand: 'Marca',
    linkText: `producto-${i + 1}`,
    categoria: categorias ? (i % categorias) + 1 : null,
    items: [{ itemId: `S${i + 1}`, name: `Producto ${i + 1}`, images: [], sellers: [{ commertialOffer: { Price: (i + 1) * 10, AvailableQuantity: 5 } }] }],
  }));
  return {
    dinamica(url) {
      if (url.pathname === '/robots.txt') return { tipo: 'text/plain', cuerpo: robots };
      if (url.pathname === '/') return { cuerpo: '<html><head><title>VTEX</title></head><body></body></html>' };
      if (url.pathname.startsWith('/api/catalog_system/pub/category/tree/')) {
        return { tipo: 'application/json', cuerpo: JSON.stringify(Array.from({ length: categorias }, (_, i) => ({ id: i + 1, name: `Cat ${i + 1}`, children: [] }))) };
      }
      if (url.pathname === '/api/catalog_system/pub/products/search') {
        const desde = Number(url.searchParams.get('_from') ?? 0);
        const hasta = Number(url.searchParams.get('_to') ?? 9);
        if (hasta - desde > 49) return { estado: 400, tipo: 'application/json', cuerpo: '"The maximum number of items allowed per page is 50."' };
        const fq = /^C:\/(\d+)\/$/.exec(url.searchParams.get('fq') ?? '');
        const lista = fq ? todos.filter((p) => p.categoria === Number(fq[1])) : todos;
        if (desde >= tope) return { estado: 400, tipo: 'application/json', cuerpo: `"The maximum number of items allowed in a search is ${tope}."` };
        const pagina = lista.slice(desde, Math.min(hasta + 1, tope));
        return {
          estado: pagina.length ? 206 : 200,
          tipo: 'application/json',
          encabezados: { resources: `${desde}-${desde + pagina.length - 1}/${lista.length}` },
          cuerpo: JSON.stringify(pagina.map(({ categoria, ...p }) => p)),
        };
      }
      return null;
    },
  };
}

/** Tienda WooCommerce con Store API pública (/wp-json/wc/store/v1/products), X-WP-TotalPages. */
export function rutasWoo(total) {
  const todos = Array.from({ length: total }, (_, i) => ({
    id: i + 1,
    name: `Woo ${i + 1}`,
    sku: `W${i + 1}`,
    permalink: `{BASE}/producto/woo-${i + 1}/`,
    prices: { price: String((i + 1) * 1000), currency_code: 'ARS', currency_minor_unit: 2 },
    is_in_stock: true,
    images: [],
    categories: [{ name: 'Cat' }],
  }));
  return {
    dinamica(url) {
      if (url.pathname === '/robots.txt') return { tipo: 'text/plain', cuerpo: 'User-agent: *\nDisallow: /wp-admin/\n' };
      if (url.pathname === '/') return { cuerpo: '<html><head><link rel="stylesheet" href="/wp-content/plugins/woocommerce/x.css"></head></html>' };
      if (url.pathname === '/wp-json/wc/store/v1/products') {
        const porPagina = Math.min(Number(url.searchParams.get('per_page') ?? 10), 10); // tope del servidor
        const pagina = Number(url.searchParams.get('page') ?? 1);
        const lote = todos.slice((pagina - 1) * porPagina, pagina * porPagina);
        return { tipo: 'application/json', encabezados: { 'x-wp-totalpages': String(Math.ceil(total / porPagina)), 'x-wp-total': String(total) }, cuerpo: JSON.stringify(lote) };
      }
      return null;
    },
  };
}

/** Sitio multipaís: robots lista sitemaps de varios países; /ar/ tiene sus propios productos. */
export function rutasLocale({ paises = 40, sitemapsProducto = 1 } = {}) {
  const otros = Array.from({ length: paises }, (_, i) => `{BASE}/uy${i}/sitemap.xml`.replace(`uy${i}`, i === 0 ? 'uy' : `x${i}`));
  return {
    dinamica(url) {
      const p = url.pathname;
      if (p === '/robots.txt') return { tipo: 'text/plain', cuerpo: `User-agent: *\nDisallow:\n${[...otros, '{BASE}/ar/sitemap.xml'].map((s) => `Sitemap: ${s}`).join('\n')}\n` };
      if (p === '/ar/' ) return { cuerpo: pagina('', 'Samsung AR') };
      if (p === '/ar/sitemap.xml') {
        const hijos = Array.from({ length: sitemapsProducto }, (_, i) => `<sitemap><loc>{BASE}/ar/productos-${i}.xml</loc></sitemap>`).join('');
        return { tipo: 'application/xml', cuerpo: `<sitemapindex><sitemap><loc>{BASE}/ar/paginas.xml</loc></sitemap>${hijos}</sitemapindex>` };
      }
      if (p === '/ar/paginas.xml') return { tipo: 'application/xml', cuerpo: '<urlset><url><loc>{BASE}/ar/info/</loc></url></urlset>' };
      const prod = /^\/ar\/productos-(\d+)\.xml$/.exec(p);
      if (prod) return { tipo: 'application/xml', cuerpo: `<urlset><url><loc>{BASE}/ar/p/tv-${prod[1]}</loc></url><url><loc>{BASE}/ar/p/celu-${prod[1]}</loc></url></urlset>` };
      const ficha = /^\/ar\/p\/(.+)$/.exec(p);
      if (ficha) return { cuerpo: pagina(ld(producto(ficha[1], 100))) };
      if (/^\/(uy|x\d+)\/sitemap\.xml$/.test(p)) return { tipo: 'application/xml', cuerpo: `<urlset><url><loc>{BASE}${p.replace('sitemap.xml', '')}p/ajeno</loc></url></urlset>` };
      return null;
    },
  };
}

/**
 * Tienda tipo PrestaShop/Magento sin sitemap: la portada solo enlaza categorías e institucionales;
 * las categorías enlazan fichas /categoria/123-nombre.html con microdata.
 */
export function rutasTiendaCategorias({ categorias = 3, porCategoria = 4, categoriaConNumero = false, fichaEnPortada = false } = {}) {
  // categoriaConNumero: la categoría parece una ficha (Newsan: /aires/de-6000-a-6999.html)
  const cats = Array.from({ length: categorias }, (_, i) => (categoriaConNumero ? `/aires/de-${(i + 6) * 1000}-a-${(i + 6) * 1000 + 999}.html` : `/${i + 10}-categoria-${i + 1}`));
  const ficha = (c, j) => (categoriaConNumero ? `/fichas/${1000 + c * 100 + j}-producto-${c + 1}-${j + 1}.html` : `${cats[c]}/${1000 + c * 100 + j}-producto-${c + 1}-${j + 1}.html`);
  const microdata = (nombre, precio) =>
    `<div itemscope itemtype="http://schema.org/Product"><h1 itemprop="name">${nombre}</h1><div itemprop="offers" itemscope itemtype="http://schema.org/Offer"><meta itemprop="price" content="${precio}"><meta itemprop="priceCurrency" content="ARS"></div></div>`;
  return {
    dinamica(url) {
      const p = url.pathname;
      if (p === '/robots.txt') return { tipo: 'text/plain', cuerpo: 'User-agent: *\nDisallow: /mi-cuenta\n' };
      if (p === '/') {
        // fichaEnPortada: la portada destaca una sola ficha (Newsan)
        const destacada = fichaEnPortada ? `<a href="${ficha(0, 0)}">destacado</a>` : '';
        return { cuerpo: pagina('', `${destacada}${cats.map((c) => `<a href="${c}">cat</a>`).join('')}<a href="/contacto">c</a><a href="/mi-cuenta">m</a><a href="/blog">b</a><a href="/carrito">x</a>`) };
      }
      const c = cats.indexOf(p);
      if (c !== -1) return { cuerpo: pagina('', Array.from({ length: porCategoria }, (_, j) => `<a href="${ficha(c, j)}">p</a>`).join('') + '<a href="/contacto">c</a>') };
      const m = /^\/(?:\d+-categoria-\d+|fichas)\/(\d+)-producto-(\d+)-(\d+)\.html$/.exec(p);
      if (m) return { cuerpo: pagina('', microdata(`Producto ${m[2]}-${m[3]}`, Number(m[1]))) };
      if (['/contacto', '/blog', '/carrito', '/mi-cuenta'].includes(p)) return { cuerpo: pagina('', 'institucional') };
      return null;
    },
  };
}

/**
 * Tienda Magento tipo Newsan: fichas /nombre-sin-numero.html marcadas con class="product-item-link".
 * Con `enlacesPorJs`, la portada y las categorías arman sus enlaces con JavaScript (requiere navegador),
 * y la portada además consulta /api/oculta, prohibida por robots.txt.
 */
export function rutasTiendaMagento({ enlacesPorJs = false } = {}) {
  const fichas = ['heladera-no-frost', 'lavarropas-carga-frontal', 'aire-split-frio-calor'];
  const enlaces = (lista) =>
    enlacesPorJs
      ? `<div id="l"></div><script>document.getElementById('l').innerHTML=${JSON.stringify(lista)};</script>`
      : lista;
  return {
    dinamica(url) {
      const p = url.pathname;
      if (p === '/robots.txt') return { tipo: 'text/plain', cuerpo: 'User-agent: *\nDisallow: /api/\n' };
      if (p === '/') {
        return { cuerpo: pagina('', `${enlaces('<a href="/electro.html">Electro</a><a href="/contacto">c</a>')}<script>fetch('/api/oculta')</script>`) };
      }
      if (p === '/electro.html') return { cuerpo: pagina('', enlaces(fichas.map((f) => `<a class="product-item-link" href="/${f}.html">${f}</a>`).join(''))) };
      const f = /^\/([a-z-]+)\.html$/.exec(p);
      if (f && fichas.includes(f[1])) return { cuerpo: pagina(ld(producto(f[1], 1000))) };
      if (p === '/api/oculta') return { tipo: 'application/json', cuerpo: '[]' };
      return null;
    },
  };
}

/** Registro Endeca (Oracle Commerce) mínimo, con la forma de Coto. */
export function registroEndeca(i, precio) {
  return {
    '@class': 'com.endeca.infront.cartridge.model.Record',
    detailsAction: { recordState: `/sitios/cdigi/productos/prod-${i}/_/R-${i}` },
    attributes: {
      'product.displayName': [`Prod ${i}`],
      'product.eanPrincipal': [String(7790000000000 + i)],
      'sku.activePrice': [`${precio}.000000`],
      'sku.quantity': ['5'],
      'record.type': ['Producto', 'SKU'],
    },
  };
}

/** Tienda sin sitemap ni enlaces de producto. */
export function rutasTiendaVacia() {
  return { '/': { cuerpo: pagina('', '<a href="/contacto">c</a>') } };
}

/** Tienda Shopify con 2 páginas en /products.json. */
export function rutasShopify(totalProductos = 3, porPagina = 2) {
  const todos = Array.from({ length: totalProductos }, (_, i) => ({
    id: i + 1,
    title: `Prod ${i + 1}`,
    handle: `prod-${i + 1}`,
    body_html: '<p>desc</p>',
    vendor: 'Shop',
    product_type: 'Tipo',
    images: [{ src: `{BASE}/img/${i + 1}.svg` }],
    variants: [{ sku: `P${i + 1}`, title: 'Default', price: `${(i + 1) * 10}.00`, available: i % 4 !== 3 }],
  }));
  return {
    dinamica(url) {
      const img = /^\/img\/(\d+)\.svg$/.exec(url.pathname);
      if (img) {
        const tono = (Number(img[1]) * 47) % 360;
        return {
          tipo: 'image/svg+xml',
          cuerpo: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="hsl(${tono} 55% 62%)"/><circle cx="50" cy="45" r="22" fill="hsl(${tono} 60% 35%)"/><rect x="22" y="72" width="56" height="10" rx="5" fill="#fff"/></svg>`,
        };
      }
      if (url.pathname !== '/products.json') return null;
      const limit = Math.min(Number(url.searchParams.get('limit') ?? 30), porPagina);
      const page = Number(url.searchParams.get('page') ?? 1);
      return { tipo: 'application/json', cuerpo: JSON.stringify({ products: todos.slice((page - 1) * limit, page * limit) }) };
    },
  };
}

export async function levantarTienda(rutas) {
  const pedidos = [];
  const servidor = createServer(async (req, res) => {
    const url = new URL(req.url, base);
    let cuerpo = '';
    for await (const trozo of req) cuerpo += trozo;
    let cuerpoJson = null;
    try {
      cuerpoJson = cuerpo ? JSON.parse(cuerpo) : null;
    } catch {
      // cuerpo no JSON
    }
    pedidos.push({ ruta: url.pathname + url.search, agente: req.headers['user-agent'], metodo: req.method, cuerpo });
    const r = rutas.dinamica?.(url, { method: req.method, cuerpoJson }) ?? rutas[url.pathname];
    if (!r) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      return res.end('no existe');
    }
    if (r.redireccion) {
      res.writeHead(302, { location: r.redireccion });
      return res.end();
    }
    res.writeHead(r.estado ?? 200, { 'content-type': `${r.tipo ?? 'text/html'}; charset=utf-8`, ...(r.encabezados ?? {}) });
    res.end(r.cuerpo.replaceAll('{BASE}', base));
  });
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  return { base, pedidos, cerrar: () => new Promise((ok) => servidor.close(ok)) };
}
