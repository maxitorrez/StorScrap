#!/usr/bin/env node
// Línea de comandos de StorScrap.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { abrirDb } from './db.js';
import { evaluarTiendas, leerLista, resumir } from './evaluar.js';
import { aCsv } from './exportar.js';
import { descubrirServicios, scrapearTienda } from './scraper.js';

const DB_POR_DEFECTO = join(import.meta.dirname, '..', 'datos', 'storscrap.db');

const AYUDA = `StorScrap — extrae el catálogo completo de tiendas online a SQLite

Uso:
  storscrap scrape <url> [opciones]   Extrae los productos de la tienda
  storscrap descubrir <url>           Lista los servicios (XHR/fetch) de la página que devuelven productos
  storscrap evaluar <lista.txt>       Mide la cobertura sobre una lista de tiendas (una URL por línea)
                                      [--max 20] [--concurrencia 3] [--tiempo 180] [--salida informe.json]
  storscrap servidor [--puerto 3000]  Abre la interfaz web en http://localhost:3000
  storscrap corridas [--db ruta]      Lista las corridas realizadas
  storscrap exportar [--db ruta] (--csv archivo | --json archivo) [--tienda url]

Opciones de scrape:
  --db <ruta>          Base SQLite (por defecto: datos/storscrap.db)
  --max <n>            Máximo de productos a guardar
  --demora <ms>        Espera entre páginas (por defecto 1000; Crawl-delay manda si es mayor)
  --navegador          Usa Chromium (Playwright) para páginas armadas con JavaScript
  --metodo <m>         auto | shopify | vtex | woocommerce | mercadolibre | lacoope | jsonld | red (por defecto auto)
                       mercadolibre: API oficial; requiere ML_CLIENT_ID y ML_CLIENT_SECRET en el entorno
                       red: abre la página con Chromium, detecta el servicio JSON
                       que trae los productos y lo pagina (implica --navegador)
  --patron <regex>     Expresión que identifica las URLs de producto
  --sin-cascada        Con auto, no probar el método red cuando JSON-LD no da productos
`;

function parsearArgs(argv) {
  const [comando, ...resto] = argv;
  const args = { comando, posicionales: [], opciones: {} };
  for (let i = 0; i < resto.length; i++) {
    const a = resto[i];
    if (a.startsWith('--')) {
      const clave = a.slice(2);
      const siguiente = resto[i + 1];
      if (siguiente === undefined || siguiente.startsWith('--')) args.opciones[clave] = true;
      else args.opciones[clave] = resto[++i];
    } else args.posicionales.push(a);
  }
  return args;
}

/** Credenciales de la app de Mercado Libre, solo desde variables de entorno (nunca por argumento). */
function credencialesMl() {
  const clientId = process.env.ML_CLIENT_ID;
  const clientSecret = process.env.ML_CLIENT_SECRET;
  return clientId && clientSecret ? { credenciales: { clientId, clientSecret } } : undefined;
}

function numero(valor, nombre) {
  if (valor === undefined) return undefined;
  const n = Number(valor);
  if (!Number.isFinite(n) || n < 0) throw new Error(`--${nombre} debe ser un número ≥ 0`);
  return n;
}

async function principal(argv) {
  const { comando, posicionales, opciones } = parsearArgs(argv);
  if (!comando || comando === '--help' || comando === '-h' || opciones.help) {
    console.log(AYUDA);
    return 0;
  }
  const rutaDb = typeof opciones.db === 'string' ? opciones.db : DB_POR_DEFECTO;

  if (comando === 'scrape') {
    const [url] = posicionales;
    if (!url) throw new Error('Falta la URL de la tienda');
    if (opciones.metodo && !['auto', 'shopify', 'vtex', 'woocommerce', 'mercadolibre', 'lacoope', 'jsonld', 'red'].includes(opciones.metodo)) {
      throw new Error('--metodo debe ser auto, shopify, vtex, woocommerce, mercadolibre, lacoope, jsonld o red');
    }
    const db = abrirDb(rutaDb);
    try {
      const r = await scrapearTienda(url, {
        db,
        max: numero(opciones.max, 'max') ?? Infinity,
        demoraMs: numero(opciones.demora, 'demora') ?? 1000,
        navegador: opciones.navegador === true,
        metodo: opciones.metodo ?? 'auto',
        cascada: opciones['sin-cascada'] !== true,
        mercadolibre: credencialesMl(),
        patron: typeof opciones.patron === 'string' ? new RegExp(opciones.patron, 'i') : undefined,
        log: (m) => console.error(m),
      });
      console.log(`✔ ${r.productos} productos guardados · ${r.errores} errores · método ${r.metodo} · corrida #${r.corrida} (${r.estado})`);
      console.log(`  Base: ${rutaDb}`);
      for (const e of db.listarErrores(r.corrida).slice(0, 5)) console.log(`  ✗ ${e.url}: ${e.mensaje}`);
      if (r.bloqueada) console.log('  ⚠ La tienda bloquea el acceso automatizado. Use su API oficial o un export del vendedor.');
      return r.estado === 'fallida' ? 2 : 0;
    } finally {
      db.cerrar();
    }
  }

  if (comando === 'evaluar') {
    const [archivo] = posicionales;
    if (!archivo) throw new Error('Falta el archivo con la lista de tiendas (una URL por línea)');
    const urls = leerLista(readFileSync(archivo, 'utf8'));
    if (!urls.length) throw new Error('La lista no tiene URLs');
    const max = numero(opciones.max, 'max') ?? 20;
    const demoraMs = numero(opciones.demora, 'demora') ?? 1000;
    const db = abrirDb(rutaDb);
    try {
      const scrapear = async (url, { senal }) => {
        const r = await scrapearTienda(url, { db, max, demoraMs, navegador: opciones.navegador === true, metodo: opciones.metodo ?? 'auto', cascada: opciones['sin-cascada'] !== true, mercadolibre: credencialesMl(), senal });
        return { ...r, motivo: db.listarErrores(r.corrida)[0]?.mensaje ?? null };
      };
      console.error(`Evaluando ${urls.length} tiendas (máx. ${max} productos c/u)…`);
      const filas = await evaluarTiendas(urls, {
        scrapear,
        concurrencia: numero(opciones.concurrencia, 'concurrencia') ?? 3,
        tiempoMaxMs: (numero(opciones.tiempo, 'tiempo') ?? 180) * 1000,
        alTerminar: (f) => console.error(`  ${f.resultado.padEnd(9)} ${f.url}  ${f.productos} prod · ${f.metodo ?? '-'}${f.motivo && f.resultado !== 'ok' ? ` · ${f.motivo.slice(0, 120)}` : ''}`),
      });
      const resumen = resumir(filas);
      if (typeof opciones.salida === 'string') writeFileSync(opciones.salida, JSON.stringify({ fecha: new Date().toISOString(), resumen, filas }, null, 2), 'utf8');
      console.log(`✔ ${resumen.ok}/${resumen.total} tiendas con productos (${Math.round(resumen.porcentaje)}%) · sin contar bloqueadas: ${resumen.porcentajeSinBloqueo}% · alcanzables: ${resumen.porcentajeAlcanzable}%`);
      console.log(`  bloqueo ${resumen.bloqueo} · inaccesible ${resumen.inaccesible} · prohibido por robots ${resumen.prohibido} · sin datos ${resumen.sin_datos} · error ${resumen.error}`);
      return 0;
    } finally {
      db.cerrar();
    }
  }

  if (comando === 'descubrir') {
    const [url] = posicionales;
    if (!url) throw new Error('Falta la URL de la página a analizar');
    const servicios = await descubrirServicios(url);
    if (!servicios.length) {
      console.log('No se encontraron servicios (XHR/fetch) con productos. Pruebe con una página de categoría o de búsqueda.');
      return 2;
    }
    console.log(`✔ ${servicios.length} servicio(s) con productos en ${url}\n`);
    servicios.forEach((s, i) => {
      console.log(`${i + 1}. ${s.metodo} ${s.url}`);
      if (s.cuerpoPedido) console.log(`   cuerpo: ${s.cuerpoPedido.length > 300 ? `${s.cuerpoPedido.slice(0, 300)}…` : s.cuerpoPedido}`);
      console.log(`   lista: ${s.ruta.length ? s.ruta.join('.') : '(raíz)'} · ${s.cantidad} productos · paginable: ${s.paginable ? 'sí' : 'no'} · robots.txt: ${s.permitido ? 'permitido' : 'PROHIBIDO'}`);
      if (s.muestra.length) console.log(`   muestra: ${s.muestra.join(' | ')}`);
    });
    console.log('\nPara extraer: storscrap scrape <url> --metodo red (usa el primero permitido)');
    return 0;
  }

  if (comando === 'servidor') {
    const { crearServidor } = await import('./servidor.js');
    const puerto = numero(opciones.puerto, 'puerto') ?? 3000;
    const db = abrirDb(rutaDb);
    const servidor = crearServidor({ db, demoraMs: numero(opciones.demora, 'demora') ?? 1000 });
    await new Promise((ok, mal) => servidor.once('error', mal).listen(puerto, '127.0.0.1', ok));
    console.log(`✔ StorScrap web en http://localhost:${servidor.address().port}  (Ctrl+C para salir)`);
    const salir = () => servidor.close(() => (db.cerrar(), process.exit(0)));
    process.once('SIGINT', salir);
    process.once('SIGTERM', salir);
    return new Promise(() => {}); // queda escuchando
  }

  if (comando === 'corridas') {
    const db = abrirDb(rutaDb);
    try {
      const corridas = db.listarCorridas();
      if (!corridas.length) console.log('Sin corridas todavía.');
      for (const c of corridas) {
        console.log(`#${c.id}  ${c.inicio}  ${c.tienda}  ${c.metodo}  ${c.estado}  ${c.productos} productos  ${c.errores} errores`);
      }
      return 0;
    } finally {
      db.cerrar();
    }
  }

  if (comando === 'exportar') {
    const db = abrirDb(rutaDb);
    try {
      const filas = typeof opciones.tienda === 'string' ? db.listarProductos(opciones.tienda).map((p) => ({ tienda: new URL(opciones.tienda).origin, ...p })) : db.listarTodos();
      if (typeof opciones.csv === 'string') writeFileSync(opciones.csv, aCsv(filas), 'utf8');
      else if (typeof opciones.json === 'string') writeFileSync(opciones.json, JSON.stringify(filas, null, 2), 'utf8');
      else throw new Error('Indique --csv <archivo> o --json <archivo>');
      console.log(`✔ ${filas.length} productos exportados`);
      return 0;
    } finally {
      db.cerrar();
    }
  }

  throw new Error(`Comando desconocido: ${comando}`);
}

principal(process.argv.slice(2)).then(
  (codigo) => {
    process.exitCode = codigo;
  },
  (e) => {
    console.error(`Error: ${e.message}\n`);
    console.error(AYUDA);
    process.exitCode = 1;
  },
);
