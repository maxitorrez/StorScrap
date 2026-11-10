// Protección SSRF: la web recibe URLs de cualquier cliente; no debe alcanzar la red interna.

import { isIP } from 'node:net';
import { lookup as lookupDns } from 'node:dns/promises';

const RANGOS_V4 = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
];

const aNumero = (ip) => ip.split('.').reduce((n, o) => n * 256 + Number(o), 0);

function v4Privada(ip) {
  const n = aNumero(ip);
  return RANGOS_V4.some(([red, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(aNumero(red) / 2 ** (32 - bits)));
}

export function esIpPrivada(ip) {
  const tipo = isIP(ip);
  if (tipo === 4) return v4Privada(ip);
  if (tipo !== 6) return true; // lo que no es una IP válida no se considera seguro
  const s = ip.toLowerCase();
  if (s === '::' || s === '::1') return true;
  const mapeada = /^::ffff:(.+)$/.exec(s);
  if (mapeada) {
    const resto = mapeada[1];
    if (isIP(resto) === 4) return v4Privada(resto);
    const [alto, bajo] = resto.split(':').map((h) => parseInt(h, 16));
    return v4Privada([alto >> 8, alto & 255, bajo >> 8, bajo & 255].join('.'));
  }
  const primero = parseInt(s.split(':')[0] || '0', 16);
  return (primero & 0xffc0) === 0xfe80 || (primero & 0xfe00) === 0xfc00 || (primero & 0xff00) === 0xff00;
}

const ERROR_INTERNA = 'Esa dirección apunta a una red interna/privada y no está permitida';

/**
 * Normaliza y valida la URL que ingresa el cliente. Devuelve el href o lanza un error legible.
 * Riesgo residual documentado: rebinding de DNS y redirecciones posteriores hacia IPs privadas.
 */
export async function validarUrlPublica(entrada, { lookup = (h) => lookupDns(h, { all: true }), permitirRedLocal = false } = {}) {
  let texto = String(entrada ?? '').trim();
  if (!texto) throw new Error('Ingrese la URL de la tienda');
  if (!/^[a-z][a-z0-9+.-]*:/i.test(texto)) texto = `https://${texto}`;
  let url;
  try {
    url = new URL(texto);
  } catch {
    throw new Error('URL inválida: revise que esté bien escrita (ej. https://tienda.com)');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('URL inválida: debe empezar con http:// o https://');
  if (!url.hostname) throw new Error('URL inválida: falta el dominio');
  if (url.username || url.password) throw new Error('URL inválida: no incluya usuario ni contraseña');
  if (permitirRedLocal) return url.href;

  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) throw new Error(ERROR_INTERNA);
  if (isIP(host)) {
    if (esIpPrivada(host)) throw new Error(ERROR_INTERNA);
    return url.href;
  }
  let direcciones;
  try {
    direcciones = await lookup(host);
  } catch {
    throw new Error(`El dominio ${host} no existe o no se pudo resolver`);
  }
  if (!direcciones?.length || direcciones.some((d) => esIpPrivada(d.address))) throw new Error(ERROR_INTERNA);
  return url.href;
}
