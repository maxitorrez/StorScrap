// E2E: CLI real (proceso hijo) + Playwright real + SQLite en disco.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { abrirDb } from '../src/db.js';
import { levantarTienda, rutasTiendaGenerica } from './tienda-falsa.js';

const ejecutar = promisify(execFile);
const CLI = join(import.meta.dirname, '..', 'src', 'cli.js');

describe('E2E CLI', () => {
  let tienda;
  let dir;
  beforeAll(async () => {
    tienda = await levantarTienda(rutasTiendaGenerica());
    dir = mkdtempSync(join(tmpdir(), 'storscrap-'));
  });
  afterAll(async () => {
    await tienda.cerrar();
    rmSync(dir, { recursive: true, force: true });
  });

  it('E2E-01 scrape con navegador (Playwright) extrae también el JSON-LD generado por JavaScript', async () => {
    const ruta = join(dir, 'nav.db');
    const { stdout } = await ejecutar(process.execPath, [CLI, 'scrape', tienda.base, '--db', ruta, '--demora', '0', '--navegador']);
    expect(stdout).toMatch(/4 productos/);
    expect(existsSync(ruta)).toBe(true);
    const db = abrirDb(ruta);
    try {
      expect(db.listarProductos(tienda.base).map((p) => p.nombre).sort()).toEqual(['Dinamico', 'Gorra', 'Remera', 'Zapatilla']);
    } finally {
      db.cerrar();
    }
  }, 60_000);

  it('E2E-02 scrape sin navegador + comando corridas + exportar CSV', async () => {
    const ruta = join(dir, 'rapido.db');
    const scrape = await ejecutar(process.execPath, [CLI, 'scrape', tienda.base, '--db', ruta, '--demora', '0']);
    expect(scrape.stdout).toMatch(/3 productos/);
    const corridas = await ejecutar(process.execPath, [CLI, 'corridas', '--db', ruta]);
    expect(corridas.stdout).toMatch(/con_errores/);
    const csv = join(dir, 'salida.csv');
    await ejecutar(process.execPath, [CLI, 'exportar', '--db', ruta, '--csv', csv]);
    const { readFileSync } = await import('node:fs');
    const lineas = readFileSync(csv, 'utf8').trim().split(/\r?\n/);
    expect(lineas[0]).toBe('tienda,url,nombre,sku,marca,categoria,precio,moneda,disponibilidad,imagenes,variantes,ultima_vez');
    expect(lineas).toHaveLength(4);
    expect(lineas.some((l) => l.includes('"Gorra"') || l.includes(',Gorra,'))).toBe(true);
  }, 30_000);

  it('E2E-03 comando desconocido o sin URL → código de salida 1 y ayuda', async () => {
    await expect(ejecutar(process.execPath, [CLI, 'volar'])).rejects.toMatchObject({ code: 1 });
    await expect(ejecutar(process.execPath, [CLI, 'scrape'])).rejects.toMatchObject({ code: 1 });
    const ayuda = await ejecutar(process.execPath, [CLI, '--help']);
    expect(ayuda.stdout).toMatch(/Uso/);
  });
});

describe('CSV', () => {
  it('CSV-01 escapa comillas, comas y saltos de línea', async () => {
    const { aCsv } = await import('../src/exportar.js');
    expect(aCsv([{ a: 'x,y', b: 'di "hola"', c: 'l1\nl2', d: null, e: 5 }], ['a', 'b', 'c', 'd', 'e'])).toBe(
      'a,b,c,d,e\r\n"x,y","di ""hola""","l1\nl2",,5\r\n',
    );
  });

  it('CSV-02 neutraliza fórmulas (inyección CSV en Excel)', async () => {
    const { aCsv } = await import('../src/exportar.js');
    expect(aCsv([{ a: '=HYPERLINK("x")' }, { a: '+1' }, { a: '-2' }, { a: '@x' }], ['a'])).toBe(
      'a\r\n"\'=HYPERLINK(""x"")"\r\n\'+1\r\n\'-2\r\n\'@x\r\n',
    );
  });
});
