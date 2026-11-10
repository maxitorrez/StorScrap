// Seguridad: la web acepta URLs de terceros, así que no debe poder apuntar a la red interna (SSRF).
import { describe, it, expect } from 'vitest';
import { esIpPrivada, validarUrlPublica } from '../src/red.js';

describe('esIpPrivada', () => {
  it.each([
    '127.0.0.1', '127.255.255.254', '10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.10',
    '169.254.169.254', '0.0.0.0', '100.64.0.1', '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1',
    '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:7f00:1',
  ])('%s es privada', (ip) => {
    expect(esIpPrivada(ip)).toBe(true);
  });

  it.each(['8.8.8.8', '172.32.0.1', '192.169.0.1', '23.45.67.89', '2606:4700::1111'])('%s es pública', (ip) => {
    expect(esIpPrivada(ip)).toBe(false);
  });
});

describe('validarUrlPublica', () => {
  const publica = async () => [{ address: '23.45.67.89', family: 4 }];

  it('RD-01 acepta una tienda pública y devuelve la URL normalizada', async () => {
    await expect(validarUrlPublica('https://tienda.com/catalogo', { lookup: publica })).resolves.toBe('https://tienda.com/catalogo');
  });

  it('RD-02 agrega https:// si el cliente lo omite', async () => {
    await expect(validarUrlPublica('tienda.com', { lookup: publica })).resolves.toBe('https://tienda.com/');
  });

  it.each([
    'http://localhost:3000/',
    'http://127.0.0.1/',
    'http://127.1/',
    'http://2130706433/',
    'http://0x7f.0.0.1/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://169.254.169.254/latest/meta-data',
    'http://192.168.0.1/',
    'http://0.0.0.0/',
  ])('RD-03 rechaza la dirección interna %s', async (url) => {
    await expect(validarUrlPublica(url, { lookup: publica })).rejects.toThrow(/red interna|privada/i);
  });

  it('RD-04 rechaza un dominio que resuelve a IP privada (aunque sea una sola de varias)', async () => {
    const mixta = async () => [{ address: '23.45.67.89', family: 4 }, { address: '10.0.0.5', family: 4 }];
    await expect(validarUrlPublica('https://interno.test/', { lookup: mixta })).rejects.toThrow(/red interna|privada/i);
  });

  it.each(['ftp://tienda.com', 'file:///etc/passwd', 'javascript:alert(1)', '', 'http://', 'https://usuario:clave@tienda.com/'])(
    'RD-05 rechaza %j',
    async (url) => {
      await expect(validarUrlPublica(url, { lookup: publica })).rejects.toThrow();
    },
  );

  it('RD-06 dominio que no resuelve → error claro', async () => {
    const falla = async () => {
      throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
    };
    await expect(validarUrlPublica('https://no-existe.test', { lookup: falla })).rejects.toThrow(/no existe|no se pudo resolver/i);
  });

  it('RD-07 con permitirRedLocal (solo pruebas/desarrollo) acepta localhost', async () => {
    await expect(validarUrlPublica('http://127.0.0.1:8080/', { permitirRedLocal: true })).resolves.toBe('http://127.0.0.1:8080/');
  });
});
