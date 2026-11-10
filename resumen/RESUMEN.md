# Resumen — StorScrap (extractor de catálogos de tiendas → SQLite)

Actualizado: 2026-11-10 17:45 · Versión: v0.1.0 · Estado: validado en local; pago y cuentas pendientes

> Leer esto primero. Abrir otros archivos solo si el próximo paso lo requiere. Uso y opciones: `README.md`. Plan a futuro: `Hoja de ruta.md`.

## 1. Retomar aquí

- **Dónde quedamos (2026-11-06 16:41):** un 503 con página antibot (caso real: Amazon) ahora se informa como **bloqueo** con la guía de usar la API oficial, en vez de un error HTTP genérico; un 503 común sigue siendo error. Prueba IN-12c en `tests/scraper.test.js`, cambio en `src/scraper.js` (regex de texto antibot).
- **En curso:** nada a medio hacer.
- **Próximo paso:** Fase 1 de la hoja de ruta: recuperar **CompraGamer y Sodimac**, que en la medición 8 pasaron de `ok` (método `red`, 1 y 4 productos) a `sin_datos`, reproducido dos veces. Primero, una prueba que reproduzca la regresión (TDD); recién después, la corrección.
- **Cómo verificar:** `npm test` → todas en verde (264 al 2026-11-06, más IN-12c; anotar el total nuevo aquí). Cobertura: `node src/cli.js evaluar datos/tiendas-ar.txt --salida datos/evaluacion-9.json` → meta ≥ 90 % de alcanzables (37/41).
- **Archivos a abrir para seguir:** `src/api-red.js`, `src/navegador.js`, `src/scraper.js` (cascada y método `red`), `datos/evaluacion-8.json` (resultado de esas dos tiendas).
- **Bloqueos / esperando al usuario:** Mercado Libre necesita credenciales `ML_CLIENT_ID` / `ML_CLIENT_SECRET` (las crea el Señor en developers.mercadolibre.com.ar). El resto no está bloqueado.

## 2. Qué es

Extrae el catálogo completo de tiendas online (nombre, SKU, marca, categoría, precio, moneda, stock, imágenes, variantes) a SQLite, con historial de precios. CLI y una interfaz web con vista previa parcial y muro de membresías (pago aún no integrado). Objetivo: convertirlo en servicio con clientes (ver `Hoja de ruta.md`).

## 3. Cómo funciona (mapa)

Stack: Node ≥ 22.13 (`node:sqlite`, ESM), Playwright 1.64.1 (Chromium), Vitest 5.1.0. Sin otras dependencias.

| Pieza | Archivo | Qué hace |
|---|---|---|
| CLI | `src/cli.js` | `scrape`, `evaluar`, `descubrir`, `corridas`, `exportar`, `servidor` |
| Orquestador | `src/scraper.js` | Elige método, descubre URLs, demoras, bloqueos, cascada, corrida |
| Adaptadores | `src/adapters/` | `shopify`, `vtex`, `woocommerce`, `mercadolibre` (solo API oficial), `lacoope` |
| Extracción HTML | `src/jsonld.js`, `src/microdata.js`, `src/endeca.js` | JSON-LD → microdata → `?format=json` (Oracle/Endeca, p. ej. Coto) |
| Descubrimiento | `src/robots.js`, `src/sitemap.js` | Reglas de rastreo y sitemaps |
| Método `red` | `src/navegador.js`, `src/api-red.js` | Captura XHR/fetch con Chromium, puntúa listas de productos, pagina el servicio |
| Datos | `src/db.js`, `src/exportar.js` | Esquema SQLite; CSV/JSON (anti inyección de fórmulas) |
| Web | `src/servidor.js`, `src/vista-previa.js`, `src/planes.js`, `src/red.js`, `public/` | HTTP + SSE, vista previa enmascarada en servidor, planes, anti-SSRF |
| Medición | `src/evaluar.js`, `datos/tiendas-ar.txt` | Cobertura sobre 47 tiendas AR; resultados `datos/evaluacion-N.json` |

Flujo: URL → redirecciones (validadas) → robots.txt → ¿plataforma con API? (Shopify/WooCommerce/VTEX/La Coope) → si no: sitemaps o enlaces → JSON-LD/microdata/Endeca → si 0 productos (solo CLI): cascada con Chromium y luego `red` → SQLite. Diagrama completo: README §"Cómo funciona".

## 4. Flujo de desarrollo

- Instalar: `npm install` y `npx playwright install chromium`
- Ejecutar: `npm start` (web en :3000) · `node src/cli.js scrape <url>`
- Pruebas: `npm test` (unitarias, integración contra tiendas falsas locales `tests/tienda-falsa.js`, E2E con Chromium real). Capturas: `STORSCRAP_CAPTURAS=<carpeta> npm test`
- Convenciones: TDD con skill `tdd-testing-validation` (RED verificado antes de implementar); casos reales que fallaron se vuelven pruebas permanentes; cada cambio de cobertura se re-mide con `evaluar` y se registra en Historial del inventario.
- Entorno: `ML_CLIENT_ID`, `ML_CLIENT_SECRET` (solo en variables de entorno, nunca en archivos ni argumentos).
- Repositorio: https://github.com/maxitorrez/StorScrap (privado, rama `main`). Fuera de Git: `datos/`, `*.db`, `.diag/`, `node_modules/`.
- Bases de prueba en `datos/` (`*.db`): no son fuente; se pueden regenerar.

## 5. Decisiones (cerradas; no reabrir sin el usuario)

- **No evadir antibots ni captchas**, ni con proxies para ocultarse ni con ayuda del cliente. Ante 403/418/429 o página de verificación: detener e informar bloqueo. Por qué: riesgo legal y principio del proyecto (`Hoja de ruta.md` §Principios). Para esas tiendas: API oficial, feed del vendedor o extensión del navegador.
- Respetar `robots.txt`, User-Agent propio y `Crawl-delay`; Chromium tampoco pide rutas prohibidas.
- Mercado Libre **solo por API oficial** (token `client_credentials`), nunca páginas del sitio.
- No desactivar la verificación TLS: las tiendas con TLS roto se clasifican `inaccesible`.
- Solo datos de producto, sin datos personales.
- SQLite con `node:sqlite` (sin dependencias nativas); PostgreSQL recién en Fase 5.
- Planes: Básico $15 (100), Profesional $50 (500), Empresa $100 (1.200), USD/USDT, en `src/planes.js`. Vista previa: 24 productos, 6 visibles, el resto enmascarado **en el servidor**.
- Cobertura se informa sobre alcanzables (sin bloqueadas ni inaccesibles).

## 6. Correcciones del usuario (cómo trabajar en este proyecto)

- Escribir archivos solo con Write/Edit, nunca por terminal (regla global; aquí se rompió con `sed -i` sobre `src/cli.js` y `printf` en una medición; observación 0005).

## 7. Trampas e intentos fallidos

- Shopee, Walmart y otras redirigen a una verificación (`/verify/traffic/error`) → se detecta como bloqueo y se detiene; no insistir.
- Amazon: un pedido por script daba 200 en búsqueda pero 503 con página antibot en la URL del Señor → solo el texto antibot lo distingue de un 503 real (IN-12c).
- `sed` en modo línea nunca coincide con un patrón que contiene `\n` → el "cambio" fue un no-op silencioso. Usar Edit.
- Shopify `/products.json` y la búsqueda de VTEX no traen moneda → `moneda` queda vacía (límite conocido, no un error).
- VTEX corta la búsqueda en ~2500 resultados → pasado el tope, recorrer por categorías.
- El método `red` depende del servicio con mayor puntaje; CompraGamer y Sodimac dejaron de dar productos por ese camino (causa sin investigar todavía).

## 8. Pendientes

- [ ] Regresión CompraGamer / Sodimac (método `red`) — próximo paso
- [ ] Mercado Libre contra la API real (faltan credenciales)
- [ ] Musimundo: clasificar `inaccesible` mientras esté en mantenimiento
- [ ] Re-medir cobertura: meta ≥ 90 % de alcanzables
- [ ] Método `red` en la web (falta validación SSRF de servicios descubiertos) y elegido por `auto`
- [ ] Pago, cuentas de usuario y descarga para miembros (Fase 3)
- [ ] Riesgo SSRF residual (redirecciones después de la portada) antes de abrir al público
- [x] Bloqueo antibot con 503 (Amazon) (2026-11-06)
- [x] Adaptador La Coope (2026-11-06)

## 9. Bitácora (una línea por sesión; condensar las viejas)

- 2026-11-05 — v0.1.0: Shopify + JSON-LD, robots, SQLite, CSV/JSON, 82 pruebas; luego interfaz web, membresías y anti-SSRF (163); prueba real allbirds.com OK.
- 2026-11-05/06 — Cobertura AR: VTEX, WooCommerce, microdata, Endeca, método `red`, cascada, Mercado Libre (sin credenciales), mediciones 1–7.
- 2026-11-06 — La Coope (API pública); medición 8: 85,4 % (35/41), regresión CompraGamer/Sodimac; Hoja de ruta escrita.
- 2026-11-06 — 503 antibot (Amazon) informado como bloqueo (IN-12c).
- 2026-11-10 — Creado este resumen.
