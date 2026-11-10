# StorScrap

Extrae el **catálogo completo** de tiendas online (nombre, SKU, marca, categoría, precio, moneda, stock, imágenes, variantes) y lo guarda en **SQLite**, con historial de precios entre corridas.

- **Node.js ≥ 22.13** (usa `node:sqlite` integrado, sin dependencias nativas) + **Playwright** (Chromium) para páginas armadas con JavaScript.
- Respeta `robots.txt` (Disallow/Allow, comodines, `Crawl-delay`) y se identifica con su User-Agent.

## Instalación

```bash
npm install
npx playwright install chromium
```

## Interfaz web

```bash
npm start            # http://localhost:3000  (--puerto, --demora, --db)
```

1. El cliente pega la URL (campo rotulado, con ayuda y ejemplos clicables).
2. Cargador + barra de avance; las imágenes aparecen **difuminadas** a medida que se extraen (SSE `/api/scrape`).
3. Vista previa gratuita: hasta 24 productos, **6 visibles**; los demás llegan **enmascarados desde el servidor** (sin precio, SKU, marca ni URL).
4. Muro "Accedé al catálogo completo" → popup de membresías: Básico $15 (100), Profesional $50 (500), Empresa $100 (1.200), en USD/USDT. Planes en `src/planes.js`.

Seguridad: bloqueo SSRF (`src/red.js`: localhost, IPs privadas/metadata, IPv4 mapeada, dominios que resuelven a privadas), anti path‑traversal en estáticos, CSP estricta, datos de la tienda insertados solo como texto, máximo 3 extracciones simultáneas. Las redirecciones de la portada se siguen a mano y cada dominio nuevo se valida antes de pedirlo. Riesgo residual: rebinding de DNS, y redirecciones en pedidos posteriores a la portada (páginas de producto, sitemaps).

**Pendiente:** el pago no está integrado (el botón del plan muestra un aviso) y no hay cuentas de usuario ni descarga para miembros.

## Uso por línea de comandos

```bash
node src/cli.js scrape https://tienda.com                # auto: Shopify o JSON-LD
node src/cli.js scrape https://tienda.com --navegador    # renderiza con Chromium
node src/cli.js scrape https://tienda.com/categoria --max 50 --demora 2000
node src/cli.js evaluar datos/tiendas-ar.txt --salida informe.json   # mide cobertura sobre una lista
node src/cli.js descubrir https://tienda.com/categoria   # lista los servicios XHR/fetch con productos
node src/cli.js scrape https://tienda.com/categoria --metodo red   # extrae desde ese servicio JSON
node src/cli.js corridas
node src/cli.js exportar --csv catalogo.csv              # o --json catalogo.json, --tienda <url>
```

| Opción | Efecto |
|---|---|
| `--db <ruta>` | Base SQLite (por defecto `datos/storscrap.db`) |
| `--max <n>` | Tope de productos |
| `--demora <ms>` | Espera entre páginas (1000 por defecto; manda `Crawl-delay` si es mayor) |
| `--navegador` | Usa Playwright/Chromium en lugar de `fetch` |
| `--metodo` | `auto` · `shopify` · `vtex` · `woocommerce` · `mercadolibre` · `lacoope` · `jsonld` · `red` (servicios de la página; implica Chromium) |

### Mercado Libre

Se extrae **solo por la API oficial** (no se piden páginas del sitio). Desde 2025 la API exige token incluso para buscar:

1. Cree una aplicación en <https://developers.mercadolibre.com.ar> (sección "Mis aplicaciones").
2. Defina las credenciales en el entorno (nunca por argumento ni en archivos del proyecto):
   ```powershell
   $env:ML_CLIENT_ID = "<App ID>"; $env:ML_CLIENT_SECRET = "<Secret Key>"
   ```
3. `node src/cli.js scrape https://listado.mercadolibre.com.ar/heladera` · también tienda oficial (`?official_store_id=`), vendedor (`_CustId_`), categoría (`/c/MLA1051`) o la portada (recorre categorías).

StorScrap pide un token de aplicación (OAuth `client_credentials`) y pagina `/sites/{SITIO}/search` de a 50, hasta 1000 resultados por búsqueda (límite de la API).
| `--sin-cascada` | Con `auto`, no prueba el método `red` cuando JSON-LD no da productos |

`evaluar <lista>`: una URL por línea (`#` = comentario). Opciones `--max` (20), `--concurrencia` (3), `--tiempo` (180 s por tienda), `--salida informe.json`. Clasifica cada tienda en `ok` · `bloqueo` · `inaccesible` (TLS que ningún navegador actual acepta, dominio inexistente) · `prohibido` (robots.txt) · `sin_datos` · `error` e informa el % total, sin contar bloqueadas, y sobre las alcanzables (sin bloqueadas ni inaccesibles).
| `--patron <regex>` | Qué URLs son de producto (por defecto `/products/`, `/producto(s)/`, `/p/`, `/item/`, `/articulo/`) |

Código de salida: `0` ok · `1` error de uso · `2` corrida fallida (0 productos).

## Cómo funciona

```
URL ─► redirecciones de la portada (máx. 5; en la web cada dominio nuevo se valida anti-SSRF antes de pedirlo)
    ─► robots.txt ─► ¿Shopify? (/products.json) · ¿WooCommerce? (/wp-json/wc/store/v1/products)
                        │ sí ─► paginar products.json ─────────────────────────┐
                        ├─► ¿VTEX? (/api/catalog_system/pub/products/search)    │
                        │ sí ─► paginar de a 50 (_from/_to); pasado el tope     │
                        │       de ~2500, recorrer por categorías ──────────────┤
                        │ no                                                    ▼
                        └─► descubrir URLs de producto ─► extraer JSON-LD ─► SQLite
                             · raíz (o raíz de país, /ar/): sitemaps, primero los de productos; en sitios
                               multipaís solo los del país; deja de leer al juntar --max candidatas
                             · otra página o sin sitemap: enlaces de esa página; si no hay fichas a la vista,
                               explora hasta 40 categorías (sin institucionales: contacto, cuenta, blog…)
                             · una "ficha" sin datos que enlaza fichas se trata como listado
                             · corta tras 15 páginas seguidas sin productos
                             · extrae JSON-LD y, si no hay, microdata schema.org (itemscope/itemprop);
                               si tampoco, prueba una vez <ficha>?format=json (Oracle Commerce/Endeca, p. ej. Coto)
                             · si el dominio final no declara sitemaps, usa los del dominio pedido y acepta
                               fichas en esos dominios de la tienda (robots.txt de cada uno; en la web, validados)
                             · fichas reconocidas por la URL o por la clase del enlace (product-item-link…)
                             · pocas fichas a la vista (< 20): también explora las categorías
                             · sin productos y sin bloqueo (solo CLI) ─► cascada: la misma extracción con
                               Chromium (enlaces armados con JavaScript) y después el método red
                             · Chromium no pide rutas del dominio que robots.txt prohíbe
```

**Método `red`** (tiendas SPA hechas en React/Vue/etc. que cargan el catálogo desde un servicio JSON):

```
URL ─► Chromium abre la página ─► captura respuestas JSON de XHR/fetch (lo que muestra la pestaña Red)
     ─► puntúa las listas que parecen productos (nombre + precio/id, imagen, url…) ─► elige el mejor servicio
     ─► robots.txt de su dominio ─► repite el pedido paginando (page/pagina/offset/_from… en query o cuerpo JSON POST)
     ─► normaliza al formato común ─► SQLite
```

Repite los pedidos con las cookies de la sesión del navegador, el User-Agent de StorScrap y la demora configurada. Se detiene ante 403/429 o una página de verificación (no intenta evadirlo), ante una página vacía, una que no trae productos nuevos o la última página incompleta (tope: 200 páginas).

| Módulo | Responsabilidad |
|---|---|
| `src/scraper.js` | Orquestador: método, descubrimiento, demoras, errores, corrida |
| `src/jsonld.js` | Product / ProductGroup / ItemList / `@graph` de schema.org → formato común |
| `src/microdata.js` | Respaldo: Product marcado con microdata (marca y oferta anidadas, Magento, PrestaShop) |
| `src/endeca.js` | Registros Endeca de `?format=json` (fichas y listados de Oracle Commerce) |
| `src/adapters/mercadolibre.js` | API oficial de Mercado Libre (token de aplicación, búsqueda paginada) |
| `src/adapters/shopify.js` | `/products.json` paginado |
| `src/adapters/vtex.js` | API pública de catálogo VTEX, paginada y por categorías |
| `src/adapters/woocommerce.js` | Store API pública de WooCommerce, paginada |
| `src/adapters/lacoope.js` | La Coope en Casa (SPA sin fichas en el HTML): API pública `api.lacoopeencasa.coop`, árbol de categorías + `POST /api/articulos/pagina`; `auto` lo elige por dominio. El listado no trae imágenes (quedan vacías) |
| `src/evaluar.js` | Medición de cobertura sobre una lista de tiendas |
| `src/robots.js` · `src/sitemap.js` | Reglas de rastreo y descubrimiento |
| `src/navegador.js` | Chromium headless (bloquea imágenes/fuentes/video); captura y repite servicios XHR/fetch |
| `src/api-red.js` | Detección de listas de productos en JSON, normalización y paginación del servicio |
| `src/db.js` | Esquema y operaciones SQLite |
| `src/exportar.js` | CSV (con protección contra inyección de fórmulas) |

### Esquema SQLite

`tiendas` · `corridas` (método, estado `ok`/`con_errores`/`fallida`, contadores) · `productos` (único por tienda+url; `imagenes` y `variantes` en JSON) · `precios` (una fila solo cuando el precio cambia) · `errores` (url + mensaje por corrida).

## Pruebas

```bash
npm test
```

264 pruebas (Vitest): unitarias (JSON-LD, microdata, Endeca, Mercado Libre y La Coope contra API falsa, exploración de categorías, precios, robots, sitemap, Shopify, VTEX, WooCommerce, redirecciones, sitios multipaís, medición de cobertura, SQLite, CSV, planes, enmascarado, SSRF, detección/paginación de servicios), integración del servidor (SSE, estáticos, traversal) contra tiendas falsas HTTP locales, y E2E con Chromium real (CLI e interfaz: cargador, desenfoque, lista parcial, popup, móvil, XSS; método `red` contra una tienda SPA con servicios GET y POST, 429 y robots). Capturas de revisión: `STORSCRAP_CAPTURAS=<carpeta> npm test`.

## Límites conocidos

- Tiendas sin JSON-LD ni Shopify: probar `descubrir` + `--metodo red`; si los datos están solo en el HTML visual, requieren un adaptador propio en `src/adapters/`.
- Método `red`: usa un solo servicio (el de mayor puntaje) y no lo elige `auto` todavía; no está expuesto en la interfaz web (la validación SSRF de los servicios descubiertos queda pendiente para hacerlo). Servicios GraphQL con cursores (`after: "abc"`) no se paginan: se guarda solo la primera página. Sin URL propia en el JSON, el producto se identifica como `<página>#producto-<id>`.
- Sin descubrimiento por paginación de categorías: en la raíz usa sitemaps; en otra URL, solo los enlaces de esa página.
- Shopify `/products.json` y la búsqueda de VTEX no informan la moneda (`moneda` queda vacía).
- Tiendas con TLS mal configurado (certificado sin intermedio, solo TLS 1.0/1.1): fallan con `fetch failed`. No se desactiva la verificación de certificados.
- El CSV no lleva BOM: al abrir en Excel, importar como UTF-8.
- **Tiendas con anti-bot** (p. ej. Shopee: redirige a `/verify/traffic/error`) o que responden 403/429: StorScrap lo detecta, lo informa como bloqueo y detiene la corrida. No intenta evadirlo; para esas tiendas, usar su API oficial o un export del vendedor.
- Úselo respetando los términos de cada tienda.
