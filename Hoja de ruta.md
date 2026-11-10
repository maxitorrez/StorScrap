---
title: StorScrap — Hoja de ruta
date: 2026-11-06
tags:
  - storscrap
  - hoja-de-ruta
related: "[[StorScrap/README|StorScrap]]"
estado: borrador
---

# StorScrap — Hoja de ruta

Plan para llevar StorScrap de prototipo validado en local a servicio con clientes reales. Ver el funcionamiento actual en [[StorScrap/README|README]].

> [!info] Punto de partida (2026-11-06)
> - Cobertura medida sobre 47 tiendas argentinas: **35/41 alcanzables (85,4 %)**, medición 8 (`datos/evaluacion-*.json`). Meta: 90 % (37/41).
> - Fuera de la cuenta: 4 bloquean bots (La Anónima, Full H4rd, Changomás, Megatone) y 2 tienen TLS que ningún navegador acepta (Libertad, Pigmento).
> - Pendientes de cobertura: Mercado Libre (adaptador listo, faltan credenciales `ML_CLIENT_ID`/`ML_CLIENT_SECRET`), CompraGamer y Sodimac (regresión: antes entraban por el método `red` con 1 y 4 productos), Samsung, LG, Musimundo (sitio en mantenimiento).
> - 264 pruebas automatizadas. Pago, cuentas y descarga para miembros: pendientes.

## Principios que no se negocian

- **Respetar el control de cada tienda:** `robots.txt`, User-Agent propio, demoras, y detenerse ante 403/418/429 o una página de verificación.
- **No evadir antibots ni captchas**, ni en forma automática ni con ayuda del cliente. Para las tiendas protegidas: API oficial, feed del vendedor o extensión de navegador (el cliente navega con su propia sesión).
- **Solo datos de producto**, sin datos personales.
- **Proxies:** sirven para elegir *desde dónde* se mira (precio regional, otro país), nunca para ocultar *quién* mira ni para seguir después de un bloqueo.

## Fase 1 — Cerrar la cobertura en Argentina

- [ ] Recuperar CompraGamer y Sodimac (regresión del método `red`) con una prueba que la reproduzca.
- [ ] Mercado Libre contra la API real (crear la app en developers.mercadolibre.com.ar).
- [ ] Musimundo: clasificar como inaccesible mientras siga en mantenimiento.
- [ ] Volver a medir: objetivo ≥ 90 % de alcanzables.

## Fase 2 — Confiabilidad

- [ ] **Cola de trabajos y corridas programadas** (diaria / por hora según plan), con reintentos y trabajadores en paralelo; una tienda lenta no frena a las demás.
- [ ] **Monitoreo por tienda:** alerta si los productos caen bruscamente (p. ej. de 5.000 a 300) o si llegan precios vacíos. Las tiendas cambian su sitio sin avisar.
- [ ] **Medición nocturna** con `evaluar` sobre las tiendas de los clientes, para detectar adaptadores rotos antes que ellos.
- [ ] **Un pedido sirve a todos:** si varios clientes siguen la misma tienda, se extrae una vez y se reparte (menos costo, menos carga sobre la tienda).

## Fase 3 — Producto para el cliente

- [ ] Cuentas de usuario, pagos (USD/USDT, planes en `src/planes.js`) y aislamiento de datos entre clientes.
- [ ] Entrega: API propia, webhooks, Excel/CSV programado, Google Sheets.
- [ ] Campos a medida por cliente (cuotas, envío gratis, vendedor) configurables por tienda, sin tocar código.
- [ ] Historial y alertas de cambio de precio (los datos ya se guardan en la tabla `precios`).

## Fase 4 — Calidad de datos

- [ ] Validación antes de entregar: precio > 0, moneda, nombre, variaciones absurdas. Lo dudoso se marca, no se entrega en silencio.
- [ ] **Unificar el mismo producto entre tiendas por EAN/GTIN** (ya se extrae en VTEX, Coto y microdata): comparar la misma leche en Coto, Jumbo y Día.

## Fase 5 — Infraestructura y seguridad

- [ ] Migrar de SQLite a PostgreSQL; respaldos.
- [ ] Chromium en contenedores con límite de memoria.
- [ ] Cerrar el riesgo SSRF residual (redirecciones en pedidos posteriores a la portada) antes de abrir la web al público.
- [ ] Monitoreo del servicio (errores, tiempos, uso por cliente).

## Fase 6 — Mercados del exterior

Técnicamente es poco esfuerzo: VTEX, Shopify, WooCommerce, Magento y Mercado Libre son plataformas regionales o globales, y JSON-LD y microdata son estándares.

- [ ] Moneda e idioma por tienda (los separadores decimales ya se contemplan; los sitios multipaís `/ar/`, `/mx/` ya se manejan).
- [ ] Proxies por país para ver el precio local.
- [ ] Lista de tiendas por mercado y medición con `evaluar`, como en Argentina.
- [ ] **Consulta legal antes de vender en cada mercado.**

> [!warning] Riesgos legales por región
> - **Unión Europea:** derecho *sui generis* sobre bases de datos (extracción "sustancial" de catálogos) y RGPD (GDPR) si aparece cualquier dato personal (p. ej. vendedores de marketplaces).
> - **Estados Unidos:** la extracción de datos públicos tiene antecedentes favorables, pero saltear bloqueos o violar términos aceptados expone a demandas.
> - **En todos lados:** los términos de uso de cada tienda pesan más a medida que el negocio crece.

## Orden recomendado

1. Fase 1 — 90 % en Argentina.
2. Fase 2 — monitoreo, alertas y corridas programadas.
3. Fase 3 — cuentas, pagos y entrega.
4. Fase 4 — unificación por EAN.
5. Fase 5 — en paralelo con 3 y 4, antes de abrir al público.
6. Fase 6 — primer mercado exterior, con proxies de ese país y asesoramiento legal.
