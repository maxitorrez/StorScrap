// Orquestador: decide el método, descubre productos, los extrae y los guarda.

import { descargarShopify, esShopify } from './adapters/shopify.js';
import { descargarVtex, esVtex, RUTA_VTEX } from './adapters/vtex.js';
import { analizarCapturas, aProductoApi, siguientePedido, valorEnRuta } from './api-red.js';
import { extraerProductos } from './jsonld.js';
import { extraerEndeca, urlFormatoJson } from './endeca.js';
import { parsearRobots } from './robots.js';
import { ordenarSitemaps, parsearSitemap, pareceProducto, prefijoPais } from './sitemap.js';
import { descargarWoo, esWoo, RUTA_WOO } from './adapters/woocommerce.js';
import { descargarCoope, esLaCoope } from './adapters/lacoope.js';
import { descargarMl, sitioMl } from './adapters/mercadolibre.js';
import { absolutizar, ErrorBloqueo, esperar as esperarReal, verificarBloqueo } from './util.js';

export const AGENTE = 'StorScrap/0.1 (catalog scraper; respects robots.txt)';
const MAX_SITEMAPS = 50;
const RE_PAGINA_ANTIBOT = /automated access|api-services-support@|captcha|are you a robot|not a robot|unusual traffic/i;
const MAX_PAGINAS_API = 200;

async function abrirNavegador(crearNavegador) {
  return (crearNavegador ?? (await import('./navegador.js')).crearNavegador)({ agente: AGENTE });
}

/** Permiso de robots.txt para servicios que pueden estar en otro dominio (se pide el robots.txt de cada origen). */
function crearPermisoRed(origen, robotsOrigen, descargar) {
  const porOrigen = new Map([[origen, Promise.resolve(robotsOrigen)]]);
  return async (u) => {
    const x = new URL(u);
    if (!porOrigen.has(x.origin)) {
      porOrigen.set(
        x.origin,
        descargar.texto(`${x.origin}/robots.txt`).then(
          (t) => parsearRobots(t, AGENTE),
          () => parsearRobots(null, AGENTE),
        ),
      );
    }
    return (await porOrigen.get(x.origin)).permitido(x.pathname + x.search);
  };
}

/**
 * Abre la página con Chromium y lista los servicios (XHR/fetch) que devuelven productos,
 * indicando si robots.txt permite usarlos. Sirve para revisar una tienda antes de extraer.
 */
export async function descubrirServicios(url, { crearNavegador, fetch: fetchFn = fetch } = {}) {
  const inicio = validarUrl(url);
  const descargar = crearDescargador(fetchFn);
  let robots = parsearRobots(null, AGENTE);
  try {
    robots = parsearRobots(await descargar.texto(`${inicio.origin}/robots.txt`), AGENTE);
  } catch {
    // sin robots.txt: se permite todo
  }
  const permitidoRed = crearPermisoRed(inicio.origin, robots, descargar);
  const nav = await abrirNavegador(crearNavegador);
  try {
    const servicios = analizarCapturas(await nav.capturarApis(inicio.href), inicio.href);
    const resultado = [];
    for (const { json, ...s } of servicios) {
      resultado.push({ ...s, permitido: await permitidoRed(s.url), paginable: siguientePedido(s, { cantidad: s.cantidad }) !== null });
    }
    return resultado;
  } finally {
    await nav.cerrar();
  }
}

function validarUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u;
  } catch {
    // cae al error de abajo
  }
  throw new Error(`URL inválida: ${url}`);
}

function crearDescargador(fetchFn, senal) {
  const headers = { 'user-agent': AGENTE, accept: 'text/html,application/xhtml+xml,application/xml,text/plain;q=0.9,*/*;q=0.8' };
  return {
    headers,
    async texto(url) {
      return (await this.pagina(url)).texto;
    },
    /** Como texto(), pero informa también la URL final (después de redirecciones). */
    async pagina(url) {
      const limite = AbortSignal.timeout(30_000);
      let r;
      try {
        r = await fetchFn(url, { headers, signal: senal ? AbortSignal.any([limite, senal]) : limite, redirect: 'follow' });
      } catch (e) {
        // "fetch failed" no dice nada: se informa la causa (TLS, DNS, conexión).
        const codigo = e?.cause?.code;
        throw codigo ? new Error(`No se pudo conectar (${codigo})`, { cause: e }) : e;
      }
      verificarBloqueo(url, r.url, r.status);
      if (!r.ok) {
        // Algunos sitios (Amazon) rechazan a los bots con un 503 y una página que lo dice.
        if (r.status === 503 && RE_PAGINA_ANTIBOT.test((await r.text().catch(() => '')).slice(0, 20_000))) {
          throw new ErrorBloqueo('Bloqueado por la tienda (HTTP 503: rechaza el acceso automatizado)');
        }
        throw new Error(`HTTP ${r.status}`);
      }
      return { texto: await r.text(), url: r.url || url };
    },
  };
}

// Clases con las que las plataformas marcan el enlace de cada tarjeta de producto (Magento, WooCommerce, etc.).
const RE_CLASE_FICHA = /(^|\s)(product-item-link|product-item-photo|product-link|product__link|product-card__link|woocommerce-LoopProduct-link|product-name|product-title)(\s|$)/i;

function enlacesDeProducto(html, urlPagina, origen, patron) {
  const urls = new Set();
  for (const [etiqueta] of html.matchAll(/<a\b[^>]*>/gi)) {
    const href = /\bhref\s*=\s*["']([^"'#]+)["']/i.exec(etiqueta)?.[1];
    const abs = href && absolutizar(href, urlPagina);
    if (!abs || new URL(abs).origin !== origen) continue;
    const clase = /\bclass\s*=\s*["']([^"']*)["']/i.exec(etiqueta)?.[1] ?? '';
    const porClase = !patron && RE_CLASE_FICHA.test(clase) && !RE_ESTATICO.test(new URL(abs).pathname);
    if (porClase || pareceProducto(abs, patron)) urls.add(abs);
  }
  return [...urls];
}

/**
 * Recorre sitemaps (primero los de productos; con prefijo de país, solo los de ese país) y devuelve
 * las URLs de producto. Deja de leer cuando ya tiene `max` candidatas.
 */
const MAX_CATEGORIAS = 40;
const MAX_COLA = 20_000;
const MAX_FALLOS_SEGUIDOS = 15;
const MIN_FICHAS_A_LA_VISTA = 20;
// Secciones que no son catálogo (se compara cada segmento de la ruta completo).
const RE_NO_CATALOGO =
  /^(login|logout|ingresar|account|mi-?cuenta|cuenta|customer|cart|carrito|checkout|contact|contacto|ayuda|help|faq|preguntas-frecuentes|blog|noticias|prensa|institucional|nosotros|quienes-somos|sucursales|locales|terminos|terminos-y-condiciones|condiciones|privacidad|legales|politicas?|trabaja-con-nosotros|empleos?|wishlist|favoritos|compare|registro|register|newsletter|wp-admin|wp-login\.php)$/i;
const RE_ESTATICO = /\.(css|js|json|xml|png|jpe?g|gif|webp|svg|ico|pdf|zip|woff2?|ttf|mp4)$/i;

/** Enlaces del mismo dominio que pueden ser categorías: ni productos, ni institucionales, ni archivos. */
function enlacesDeCategoria(html, urlPagina, origen, patron) {
  const urls = new Set();
  for (const [, href] of html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"'#]+)["']/gi)) {
    const abs = absolutizar(href, urlPagina);
    if (!abs) continue;
    const u = new URL(abs);
    if (u.origin !== origen || u.search || pareceProducto(abs, patron) || RE_ESTATICO.test(u.pathname)) continue;
    const segmentos = u.pathname.split('/').filter(Boolean);
    if (!segmentos.length || segmentos.length > 4 || segmentos.some((s) => RE_NO_CATALOGO.test(s))) continue;
    if (u.href === new URL(urlPagina).href) continue;
    urls.add(u.href);
  }
  return [...urls];
}

async function urlsDeSitemaps(semillas, descargar, log, { prefijo = null, patron, max = Infinity } = {}) {
  const pendientes = ordenarSitemaps(semillas, prefijo);
  const vistos = new Set();
  const urls = new Set();
  while (pendientes.length && vistos.size < MAX_SITEMAPS && urls.size < max) {
    const s = pendientes.shift();
    if (vistos.has(s)) continue;
    vistos.add(s);
    try {
      const r = parsearSitemap(await descargar.texto(s));
      pendientes.unshift(...ordenarSitemaps(r.sitemaps, prefijo).filter((x) => !vistos.has(x)));
      // los de productos de este índice van primero; los demás, al final de la cola
      const restantes = pendientes.splice(0);
      pendientes.push(...ordenarSitemaps(restantes, prefijo));
      for (const u of r.urls) {
        if (prefijo && !new URL(u).pathname.toLowerCase().startsWith(prefijo.toLowerCase())) continue;
        if (pareceProducto(u, patron)) urls.add(u);
      }
    } catch (e) {
      log(`  sitemap ${s}: ${e.message}`);
    }
  }
  return [...urls];
}

const MAX_SALTOS = 5;

/**
 * Sigue a mano las redirecciones de la portada (máx. 5 saltos). Cada dominio nuevo pasa por
 * `validarDestino` ANTES de pedirlo, así la web nunca toca una red interna por una redirección.
 * @returns {{final: URL, error: Error|null}} si no se pudo consultar, final = la URL pedida
 */
async function resolverRedireccion(inicio, fetchFn, headers, senal, validarDestino) {
  let actual = inicio;
  for (let salto = 0; salto < MAX_SALTOS; salto++) {
    let r;
    try {
      const limite = AbortSignal.timeout(20_000);
      r = await fetchFn(actual.href, { headers, redirect: 'manual', signal: senal ? AbortSignal.any([limite, senal]) : limite });
      await r.body?.cancel?.().catch(() => {});
    } catch {
      return { final: actual, error: null };
    }
    const destino = r.status >= 300 && r.status < 400 ? r.headers.get('location') : null;
    if (!destino) return { final: actual, error: null };
    let siguiente;
    try {
      siguiente = new URL(destino, actual);
    } catch {
      return { final: actual, error: null };
    }
    if (siguiente.protocol !== 'http:' && siguiente.protocol !== 'https:') return { final: actual, error: null };
    // Una redirección a una página de verificación no es un dominio canónico: la detecta verificarBloqueo.
    if (/\/(verify|captcha|challenge|blocked|robot-?check)\b/i.test(siguiente.pathname)) return { final: actual, error: null };
    if (siguiente.origin !== actual.origin && validarDestino) {
      try {
        await validarDestino(siguiente.href);
      } catch (e) {
        return { final: inicio, error: e };
      }
    }
    actual = siguiente;
  }
  return { final: actual, error: null };
}

/**
 * Extrae el catálogo de una tienda y lo guarda en la base.
 * @returns {{corrida:number, metodo:string, productos:number, errores:number, estado:string}}
 */
export async function scrapearTienda(url, opciones) {
  const pedido = validarUrl(url);
  const {
    db,
    max = Infinity,
    demoraMs = 1000,
    metodo: metodoPedido = 'auto',
    navegador = false,
    patron,
    fetch: fetchFn = fetch,
    esperar = esperarReal,
    crearNavegador,
    log = () => {},
    alInicio,
    alProducto,
    senal,
    cascada = false,
    validarDestino,
    mercadolibre: opcionesMl,
    lacoope: opcionesCoope,
  } = opciones;
  const descargar = crearDescargador(fetchFn, senal);

  // La portada puede redirigir al dominio canónico (www → sin www, dominio nuevo): se trabaja sobre ese.
  // En la web, el destino nuevo pasa por la misma validación anti-SSRF que la URL ingresada.
  // Mercado Libre se extrae solo por su API oficial: no se piden páginas del sitio.
  const esMercadoLibre = sitioMl(pedido.href) !== null && (metodoPedido === 'auto' || metodoPedido === 'mercadolibre');
  const { final, error: errorInicial } = esMercadoLibre
    ? { final: pedido, error: null }
    : await resolverRedireccion(pedido, fetchFn, descargar.headers, senal, validarDestino);
  const inicio = final.origin !== pedido.origin ? final : pedido;
  const origen = inicio.origin;

  let robots = parsearRobots(null, AGENTE);
  // Destino rechazado: no se hace ningún pedido más (seguirían la misma redirección).
  if (!errorInicial && !esMercadoLibre) {
    try {
      robots = parsearRobots(await descargar.texto(`${origen}/robots.txt`), AGENTE);
    } catch {
      // sin robots.txt: se permite todo
    }
  }
  // Si el dominio final no declara sitemaps, se usan los que declara el dominio pedido (Coto:
  // cotodigital3.com.ar declara el sitemap de cotodigital.com.ar y redirige a coto.com.ar).
  let sitemapsPedido = [];
  const origenesTienda = new Set([origen, pedido.origin]);
  if (!errorInicial && !robots.sitemaps.length && pedido.origin !== origen) {
    try {
      sitemapsPedido = parsearRobots(await descargar.texto(`${pedido.origin}/robots.txt`), AGENTE).sitemaps;
    } catch {
      // sin robots.txt en el dominio pedido
    }
  }
  const demora = Math.max(demoraMs, (robots.crawlDelay ?? 0) * 1000);
  const permitido = (u) => robots.permitido(new URL(u).pathname + new URL(u).search);

  let metodo = esMercadoLibre ? 'mercadolibre' : metodoPedido;
  // La Coope en Casa no tiene fichas en el HTML ni sitemap de productos: se usa su API pública.
  if (metodo === 'auto' && !errorInicial && esLaCoope(origen)) metodo = 'lacoope';
  if (metodo === 'auto' && !errorInicial) {
    const shopify = permitido(`${origen}/products.json`) && (await esShopify(origen, { fetch: fetchFn, headers: descargar.headers }));
    const vtex = !shopify && permitido(`${origen}${RUTA_VTEX}?_from=0&_to=0`) && (await esVtex(origen, { fetch: fetchFn, headers: descargar.headers }));
    const woo = !shopify && !vtex && permitido(`${origen}${RUTA_WOO}?per_page=1`) && (await esWoo(origen, { fetch: fetchFn, headers: descargar.headers }));
    metodo = shopify ? 'shopify' : vtex ? 'vtex' : woo ? 'woocommerce' : 'jsonld';
  }
  alInicio?.({ tienda: origen, metodo });
  log(`Tienda ${origen} · método ${metodo}`);

  const corrida = db.iniciarCorrida(origen, metodo);
  let productos = 0;
  let errores = 0;
  let bloqueada = false;
  const guardar = (p) => {
    db.guardarProducto(corrida, p);
    alProducto?.(p, productos);
    productos++;
  };
  const fallar = (u, e) => {
    if (senal?.aborted) return; // cancelado por el cliente: no es un error de la tienda
    errores++;
    if (e instanceof ErrorBloqueo) bloqueada = true;
    db.registrarError(corrida, u, e.message ?? String(e));
    log(`  ✗ ${u}: ${e.message ?? e}`);
  };

  const ejecutar = async (metodo, { conNavegador = navegador } = {}) => {
  if (metodo === 'shopify') {
    try {
      await descargarShopify(origen, {
        fetch: fetchFn,
        esperar,
        demoraMs: demora,
        max,
        senal,
        headers: descargar.headers,
        alProducto: guardar,
        alPagina: (n, cantidad) => log(`  página ${n} · ${cantidad} productos`),
      });
    } catch (e) {
      fallar(`${origen}/products.json`, e);
    }
  } else if (metodo === 'mercadolibre') {
    try {
      await descargarMl(inicio.href, {
        fetch: fetchFn,
        esperar,
        demoraMs: demora,
        max,
        senal,
        log,
        apiBase: opcionesMl?.apiBase,
        credenciales: opcionesMl?.credenciales,
        alProducto: guardar,
        alPagina: (n, cantidad) => log(`  página ${n} · ${cantidad} productos`),
      });
    } catch (e) {
      fallar(inicio.href, e);
    }
  } else if (metodo === 'woocommerce') {
    try {
      await descargarWoo(origen, {
        fetch: fetchFn,
        esperar,
        demoraMs: demora,
        max,
        senal,
        headers: descargar.headers,
        alProducto: guardar,
        alPagina: (n, cantidad) => log(`  página ${n} · ${cantidad} productos`),
      });
    } catch (e) {
      fallar(`${origen}${RUTA_WOO}`, e);
    }
  } else if (metodo === 'lacoope') {
    try {
      await descargarCoope(origen, {
        fetch: fetchFn,
        esperar,
        demoraMs: demora,
        max,
        senal,
        log,
        apiBase: opcionesCoope?.apiBase,
        alProducto: guardar,
        alPagina: (n, cantidad) => log(`  página ${n} · ${cantidad} productos`),
      });
    } catch (e) {
      fallar(`${opcionesCoope?.apiBase ?? 'https://api.lacoopeencasa.coop'}/api/articulos/pagina`, e);
    }
  } else if (metodo === 'vtex') {
    try {
      await descargarVtex(origen, {
        fetch: fetchFn,
        esperar,
        demoraMs: demora,
        max,
        senal,
        log,
        headers: descargar.headers,
        alProducto: guardar,
        alPagina: (n, cantidad) => log(`  página ${n} · ${cantidad} productos`),
      });
    } catch (e) {
      fallar(`${origen}${RUTA_VTEX}`, e);
    }
  } else if (metodo === 'red') {
    let nav = null;
    try {
      nav = await abrirNavegador(crearNavegador);
      const permitidoRed = crearPermisoRed(origen, robots, descargar);
      const servicios = analizarCapturas(await nav.capturarApis(inicio.href), inicio.href);
      const usables = [];
      for (const s of servicios) if (await permitidoRed(s.url)) usables.push(s);
      const prohibidos = servicios.length - usables.length;
      log(`  ${servicios.length} servicios con productos${prohibidos ? ` (${prohibidos} prohibidos por robots.txt)` : ''}`);
      if (!usables.length) {
        throw new Error(
          prohibidos
            ? 'Los servicios que devuelven productos están prohibidos por robots.txt'
            : 'No se encontró ningún servicio (XHR/fetch) que devuelva productos. Pruebe "storscrap descubrir <url>" en una página de categoría o búsqueda',
        );
      }
      const [servicio] = usables;
      log(`  servicio: ${servicio.metodo} ${servicio.url}`);
      const vistos = new Set();
      const guardarLista = (items) => {
        let nuevos = 0;
        for (const o of items) {
          if (productos >= max || senal?.aborted) break;
          const p = aProductoApi(o, { base: inicio.href });
          if (!p || vistos.has(p.url)) continue;
          vistos.add(p.url);
          guardar(p);
          nuevos++;
        }
        return nuevos;
      };
      guardarLista(valorEnRuta(servicio.json, servicio.ruta));
      let pedido = servicio;
      for (let pagina = 2; pagina <= MAX_PAGINAS_API && productos < max && !senal?.aborted; pagina++) {
        pedido = siguientePedido(pedido, { cantidad: servicio.cantidad });
        if (!pedido || !(await permitidoRed(pedido.url))) break;
        if (demora > 0) await esperar(demora);
        if (senal?.aborted) break;
        let items;
        try {
          items = valorEnRuta(await nav.pedir(pedido), servicio.ruta);
        } catch (e) {
          fallar(pedido.url, e);
          if (e instanceof ErrorBloqueo) log('  La tienda bloqueó el acceso automatizado: se detiene la corrida (no se intenta evadirlo).');
          break;
        }
        if (!Array.isArray(items) || !items.length) break;
        const nuevos = guardarLista(items);
        log(`  página ${pagina} · ${nuevos} productos nuevos`);
        if (!nuevos || items.length < servicio.cantidad) break; // última página o el servicio repite resultados
      }
    } catch (e) {
      fallar(inicio.href, e);
    } finally {
      await nav?.cerrar();
    }
  } else {
    let nav = null;
    try {
      if (conNavegador) {
        // Chromium tampoco pide rutas del dominio que robots.txt prohíbe (scripts, servicios).
        const permitidoNav = (u) => {
          try {
            return new URL(u).origin !== origen || permitido(u);
          } catch {
            return true;
          }
        };
        nav = await (crearNavegador ?? (await import('./navegador.js')).crearNavegador)({ agente: AGENTE, permitido: permitidoNav });
      }
      const obtenerHtml = nav ? (u) => nav.obtenerHtml(u) : (u) => descargar.texto(u);
      const obtenerPagina = nav ? async (u) => ({ texto: await nav.obtenerHtml(u), url: u }) : (u) => descargar.pagina(u);
      // Fichas en otros dominios de la misma tienda (los del sitemap declarado): robots.txt de cada uno.
      const permisoRed = crearPermisoRed(origen, robots, descargar);
      const permitidoFicha = async (u) => {
        const o = new URL(u).origin;
        if (o === origen) return permitido(u);
        return origenesTienda.has(o) && (await permisoRed(u));
      };
      let endeca = null; // null = sin probar · true/false según la primera ficha sin datos

      // 1. Descubrir páginas de producto
      let candidatas = [];
      // Raíz de la tienda, o raíz de un país en un sitio multipaís (/ar/).
      const prefijo = prefijoPais(inicio.pathname);
      const esRaiz = inicio.pathname === '/' || inicio.pathname === '' || (prefijo && inicio.pathname.toLowerCase() === prefijo.toLowerCase());
      if (esRaiz) {
        const propias = prefijo ? [`${origen}${prefijo}sitemap.xml`] : [];
        const declarados = robots.sitemaps.length ? robots.sitemaps : sitemapsPedido;
        // Los sitemaps en otros dominios los declara la propia tienda; en la web, cada dominio se valida antes.
        const validos = [];
        for (const s of declarados) {
          const o = new URL(s).origin;
          if (o !== origen && o !== pedido.origin && validarDestino) {
            try {
              await validarDestino(s);
            } catch (e) {
              log(`  sitemap ${s}: ${e.message}`);
              continue;
            }
          }
          validos.push(s);
          origenesTienda.add(o);
        }
        const semillas = validos.length ? [...propias, ...validos] : [...propias, `${origen}/sitemap.xml`];
        candidatas = await urlsDeSitemaps([...new Set(semillas)], descargar, log, { prefijo, patron, max });
      }
      if (!candidatas.length) {
        try {
          const html = await obtenerHtml(inicio.href);
          candidatas = enlacesDeProducto(html, inicio.href, origen, patron);
          if (pareceProducto(inicio.href, patron)) candidatas.unshift(inicio.href);
          // Pocas o ninguna ficha a la vista (portadas que destacan 1-2 productos): se recorren las categorías.
          if (candidatas.length < Math.min(max, MIN_FICHAS_A_LA_VISTA)) {
            const categorias = enlacesDeCategoria(html, inicio.href, origen, patron).filter(permitido).slice(0, MAX_CATEGORIAS);
            if (categorias.length) log(`  ${candidatas.length} fichas a la vista: se exploran ${categorias.length} categorías`);
            const vistas = new Set(candidatas);
            for (const c of categorias) {
              if (vistas.size >= max || senal?.aborted) break;
              if (demora > 0) await esperar(demora);
              try {
                for (const u of enlacesDeProducto(await obtenerHtml(c), c, origen, patron)) vistas.add(u);
              } catch (e) {
                if (e instanceof ErrorBloqueo) throw e;
                log(`  categoría ${c}: ${e.message}`);
              }
            }
            candidatas = [...vistas];
          }
        } catch (e) {
          fallar(inicio.href, e);
        }
      }
      const urls = [];
      for (const u of new Set(candidatas)) if (await permitidoFicha(u)) urls.push(u);
      log(`  ${urls.length} páginas de producto candidatas`);
      if (!urls.length && !errores) {
        fallar(
          inicio.href,
          new Error('No se encontró ninguna página de producto (sin sitemap útil ni enlaces reconocibles). Pruebe --patron <regex> con el formato de URL de producto de la tienda, --navegador, o --metodo red (servicios XHR/fetch de la página)'),
        );
      }

      // 2. Extraer y guardar
      // Una "ficha" sin productos que enlaza fichas es un listado: se agregan sus enlaces a la cola.
      const cola = [...urls];
      const encolados = new Set(urls);
      let fallosSeguidos = 0;
      for (let i = 0; i < cola.length; i++) {
        const u = cola[i];
        if (productos >= max || senal?.aborted) break;
        if (i > 0 && demora > 0) await esperar(demora);
        if (senal?.aborted) break;
        try {
          const { texto: html, url: final } = await obtenerPagina(u);
          // Una redirección a una ruta prohibida del dominio final también se respeta.
          if (new URL(final).origin === origen && !permitido(final)) throw new Error('Prohibido por robots.txt (después de la redirección)');
          let encontrados = extraerProductos(html, final);
          // Ficha SPA de Oracle Commerce/Endeca: los datos están en la misma URL con ?format=json.
          if (!encontrados.length && endeca !== false) {
            // Primero sobre la URL del sitemap (Coto: la redirección conserva ?format=json y llega a la
            // ruta interna con datos); después sobre la URL final.
            for (const base of new Set([u, final])) {
              try {
                encontrados = extraerEndeca(JSON.parse(await descargar.texto(urlFormatoJson(base))), final);
              } catch (e) {
                if (e instanceof ErrorBloqueo) throw e;
                encontrados = [];
              }
              if (encontrados.length) break;
            }
            if (endeca === null) {
              endeca = encontrados.length > 0;
              if (endeca) log('  ficha Endeca: se usan los datos de ?format=json');
            }
          }
          if (!encontrados.length) {
            const nuevos = enlacesDeProducto(html, u, origen, patron).filter((x) => !encolados.has(x) && permitido(x));
            if (nuevos.length && cola.length < MAX_COLA) {
              for (const x of nuevos.slice(0, MAX_COLA - cola.length)) {
                encolados.add(x);
                cola.push(x);
              }
              log(`  listado ${u}: ${nuevos.length} fichas`);
              continue;
            }
            throw new Error('Página sin productos (JSON-LD)');
          }
          fallosSeguidos = 0;
          for (const p of encontrados) {
            if (productos >= max || senal?.aborted) break;
            guardar(p);
          }
          log(`  ✓ ${u}`);
        } catch (e) {
          fallar(u, e);
          if (e instanceof ErrorBloqueo) {
            log('  La tienda bloqueó el acceso automatizado: se detiene la corrida (no se intenta evadirlo).');
            break;
          }
          if (++fallosSeguidos >= MAX_FALLOS_SEGUIDOS && productos === 0) {
            fallar(inicio.href, new Error(`${MAX_FALLOS_SEGUIDOS} páginas seguidas sin productos: se detiene (el patrón de URL no coincide con las fichas de esta tienda; pruebe --patron)`));
            break;
          }
        }
      }
    } finally {
      await nav?.cerrar();
    }
  }
  };

  if (errorInicial) fallar(inicio.href, errorInicial);
  else await ejecutar(metodo);
  // Cascada (solo CLI): si la detección automática terminó sin productos y sin bloqueo,
  // se prueba con los servicios XHR/fetch de la página. La web no la usa (falta validar SSRF de los servicios).
  const sigueSinNada = () => productos === 0 && !bloqueada && !senal?.aborted;
  if (cascada && !errorInicial && metodoPedido === 'auto' && metodo === 'jsonld' && sigueSinNada()) {
    // 1) la misma extracción con la página renderizada por Chromium (enlaces armados con JavaScript)
    if (!navegador) {
      log('  Sin productos sin navegador: se reintenta con Chromium');
      metodo = 'navegador';
      await ejecutar(metodo, { conNavegador: true });
    }
    // 2) los servicios XHR/fetch de la página
    if (sigueSinNada()) {
      log('  Sin productos por JSON-LD: se prueba con los servicios de la página (método red)');
      metodo = 'red';
      await ejecutar(metodo);
    }
  }

  const estado = senal?.aborted ? 'cancelada' : productos === 0 ? 'fallida' : errores ? 'con_errores' : 'ok';
  db.cerrarCorrida(corrida, { estado, productos, errores, metodo });
  return { corrida, tienda: origen, metodo, productos, errores, estado, bloqueada };
}
