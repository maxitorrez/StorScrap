// Fase 0: medición de cobertura sobre una lista de tiendas.
import { describe, it, expect } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { leerLista, clasificar, evaluarTiendas, resumir } from '../src/evaluar.js';
import { levantarTienda, rutasTiendaGenerica, rutasTiendaBloqueada, rutasTiendaVacia } from './tienda-falsa.js';

const ejecutar = promisify(execFile);
const CLI = join(import.meta.dirname, '..', 'src', 'cli.js');

describe('leerLista', () => {
  it('EV-01 una URL por línea; ignora vacías, comentarios y duplicados', () => {
    expect(leerLista('https://a.test/\n\n# comentario\n  https://b.test  \nhttps://a.test/\n')).toEqual(['https://a.test/', 'https://b.test']);
  });
});

describe('clasificar', () => {
  it('EV-02 ok si hubo productos; bloqueo si la tienda bloqueó; sin_datos o error según el motivo', () => {
    expect(clasificar({ productos: 3, bloqueada: false })).toBe('ok');
    expect(clasificar({ productos: 0, bloqueada: true })).toBe('bloqueo');
    expect(clasificar({ productos: 0, bloqueada: false, motivo: 'Página sin productos (JSON-LD)' })).toBe('sin_datos');
    expect(clasificar({ productos: 0, bloqueada: false, motivo: 'No se encontró ninguna página de producto' })).toBe('sin_datos');
    expect(clasificar({ productos: 0, bloqueada: false, motivo: 'fetch failed' })).toBe('error');
    expect(clasificar({ productos: 0, bloqueada: false, excepcion: 'Tiempo agotado' })).toBe('error');
  });
});

describe('clasificar: sitios inaccesibles', () => {
  it('EV-07 TLS que ningún cliente actual acepta o dominio inexistente → inaccesible (no cuenta como falla de StorScrap)', () => {
    expect(clasificar({ productos: 0, bloqueada: false, motivo: 'No se pudo conectar (ERR_SSL_VERSION_OR_CIPHER_MISMATCH)' })).toBe('inaccesible');
    expect(clasificar({ productos: 0, bloqueada: false, motivo: 'No se pudo conectar (ERR_SSL_UNSUPPORTED_PROTOCOL)' })).toBe('inaccesible');
    expect(clasificar({ productos: 0, bloqueada: false, motivo: 'No se pudo conectar (ENOTFOUND)' })).toBe('inaccesible');
    // forma real que devuelve Node (2026-11-06, Pigmento)
    expect(clasificar({ productos: 0, bloqueada: false, motivo: 'No se pudo conectar (ERR_SSL_SSL/TLS_ALERT_HANDSHAKE_FAILURE)' })).toBe('inaccesible');
    expect(clasificar({ productos: 0, bloqueada: false, motivo: 'No se pudo conectar (ECONNRESET)' })).toBe('error');
  });

  it('EV-08 el resumen excluye bloqueadas e inaccesibles del porcentaje alcanzable', () => {
    const r = resumir([{ resultado: 'ok' }, { resultado: 'ok' }, { resultado: 'ok' }, { resultado: 'bloqueo' }, { resultado: 'inaccesible' }, { resultado: 'error' }]);
    expect(r).toMatchObject({ total: 6, inaccesible: 1, porcentajeSinBloqueo: 60, porcentajeAlcanzable: 75 });
  });
});

describe('evaluarTiendas', () => {
  it('EV-03 corre cada tienda con la función inyectada, respeta la concurrencia y captura excepciones', async () => {
    let activas = 0;
    let maxActivas = 0;
    const scrapear = async (url) => {
      activas++;
      maxActivas = Math.max(maxActivas, activas);
      await new Promise((r) => setTimeout(r, 10));
      activas--;
      if (url.includes('rompe')) throw new Error('explotó');
      return { productos: url.includes('vacia') ? 0 : 5, metodo: 'jsonld', estado: 'ok', bloqueada: false, errores: 0, motivo: url.includes('vacia') ? 'Página sin productos' : null };
    };
    const filas = await evaluarTiendas(['https://a.test', 'https://vacia.test', 'https://rompe.test', 'https://b.test'], { scrapear, concurrencia: 2 });
    expect(maxActivas).toBe(2);
    expect(filas.map((f) => [f.url, f.resultado])).toEqual([
      ['https://a.test', 'ok'],
      ['https://vacia.test', 'sin_datos'],
      ['https://rompe.test', 'error'],
      ['https://b.test', 'ok'],
    ]);
    expect(filas[2].motivo).toBe('explotó');
  });

  it('EV-04 corta una tienda que excede el tiempo máximo', async () => {
    const scrapear = (url, { senal }) => new Promise((_, mal) => senal.addEventListener('abort', () => mal(new Error('cancelada'))));
    const [f] = await evaluarTiendas(['https://lenta.test'], { scrapear, tiempoMaxMs: 30 });
    expect(f.resultado).toBe('error');
    expect(f.motivo).toMatch(/tiempo/i);
  });
});

describe('resumir', () => {
  it('EV-05 porcentajes: total y excluyendo las bloqueadas', () => {
    const r = resumir([{ resultado: 'ok' }, { resultado: 'ok' }, { resultado: 'bloqueo' }, { resultado: 'sin_datos' }, { resultado: 'error' }]);
    expect(r).toMatchObject({ total: 5, ok: 2, bloqueo: 1, sin_datos: 1, error: 1, porcentaje: 40, porcentajeSinBloqueo: 50 });
  });
});

describe('E2E evaluar (CLI contra tiendas falsas)', () => {
  it('EV-06 genera el informe JSON y muestra el porcentaje', async () => {
    const tiendas = await Promise.all([levantarTienda(rutasTiendaGenerica()), levantarTienda(rutasTiendaBloqueada()), levantarTienda(rutasTiendaVacia())]);
    const dir = mkdtempSync(join(tmpdir(), 'storscrap-ev-'));
    try {
      const lista = join(dir, 'lista.txt');
      writeFileSync(lista, tiendas.map((t) => t.base).join('\n'));
      const informe = join(dir, 'informe.json');
      const { stdout } = await ejecutar(process.execPath, [CLI, 'evaluar', lista, '--max', '2', '--demora', '0', '--salida', informe, '--db', join(dir, 'ev.db')]);
      expect(stdout).toMatch(/1\/3 tiendas con productos \(33%\)/);
      const datos = JSON.parse(readFileSync(informe, 'utf8'));
      expect(datos.filas.map((f) => f.resultado)).toEqual(['ok', 'bloqueo', 'sin_datos']);
      expect(datos.resumen.total).toBe(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      await Promise.all(tiendas.map((t) => t.cerrar()));
    }
  }, 60_000);
});
