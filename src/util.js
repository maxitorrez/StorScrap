// Utilidades compartidas: precios, disponibilidad, texto y URLs.

const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodificarEntidades(texto) {
  return texto.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (todo, cuerpo) => {
    if (cuerpo[0] === '#') {
      const codigo = cuerpo[1].toLowerCase() === 'x' ? parseInt(cuerpo.slice(2), 16) : parseInt(cuerpo.slice(1), 10);
      return Number.isFinite(codigo) ? String.fromCodePoint(codigo) : todo;
    }
    return ENTIDADES[cuerpo.toLowerCase()] ?? todo;
  });
}

/** Quita etiquetas HTML y normaliza espacios. */
export function limpiarHtml(html) {
  if (typeof html !== 'string') return null;
  const texto = decodificarEntidades(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  return texto || null;
}

export function texto(valor) {
  if (valor == null) return null;
  if (typeof valor === 'object') return texto(valor.name ?? valor['@value'] ?? null);
  const t = String(valor).trim();
  return t || null;
}

/**
 * Convierte un precio en número. Acepta números y textos con separadores
 * de miles/decimales en formato latino (1.299,99) o anglosajón (1,299.99).
 * Devuelve null si no es un precio válido (vacío, negativo, no numérico).
 */
export function parsearPrecio(valor) {
  if (typeof valor === 'number') return Number.isFinite(valor) && valor >= 0 ? valor : null;
  if (typeof valor !== 'string') return null;
  if (/-\s*\d/.test(valor)) return null;
  let s = valor.replace(/[^\d.,]/g, '');
  if (!/\d/.test(s)) return null;

  const ultimoPunto = s.lastIndexOf('.');
  const ultimaComa = s.lastIndexOf(',');
  if (ultimoPunto !== -1 && ultimaComa !== -1) {
    const decimal = ultimoPunto > ultimaComa ? '.' : ',';
    const miles = decimal === '.' ? ',' : '.';
    s = s.split(miles).join('').replace(decimal, '.');
  } else if (ultimoPunto !== -1 || ultimaComa !== -1) {
    const sep = ultimoPunto !== -1 ? '.' : ',';
    const partes = s.split(sep);
    const esMiles = partes.length > 2 || (partes[1].length === 3 && partes[0] !== '0' && partes[0] !== '');
    s = esMiles ? partes.join('') : partes.join('.');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const DISPONIBILIDAD = {
  instock: 'en_stock',
  limitedavailability: 'en_stock',
  onlineonly: 'en_stock',
  instoreonly: 'en_stock',
  outofstock: 'agotado',
  soldout: 'agotado',
  discontinued: 'agotado',
  preorder: 'preventa',
  presale: 'preventa',
  backorder: 'preventa',
};

export function normalizarDisponibilidad(valor) {
  if (typeof valor !== 'string') return 'desconocido';
  const clave = valor.trim().split('/').pop().toLowerCase();
  return DISPONIBILIDAD[clave] ?? 'desconocido';
}

export function absolutizar(url, base) {
  if (typeof url !== 'string' || !url.trim()) return null;
  try {
    return new URL(url.trim(), base).href;
  } catch {
    return null;
  }
}

/** Disponibilidad agregada de un producto a partir de sus variantes. */
export function disponibilidadDeVariantes(variantes) {
  if (!variantes.length) return 'desconocido';
  const estados = variantes.map((v) => v.disponibilidad);
  for (const estado of ['en_stock', 'preventa', 'agotado']) if (estados.includes(estado)) return estado;
  return 'desconocido';
}

export function precioMinimo(variantes) {
  const precios = variantes.map((v) => v.precio).filter((p) => p != null);
  return precios.length ? Math.min(...precios) : null;
}

export const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** La tienda rechazó el acceso automatizado (anti-bot, 403, 418, 429). No se intenta evadirlo. */
export class ErrorBloqueo extends Error {
  constructor(mensaje) {
    super(mensaje);
    this.name = 'ErrorBloqueo';
  }
}

const RE_PAGINA_BLOQUEO = /\/(verify|captcha|challenge|blocked|robot-?check)\b|\/cdn-cgi\/challenge/i;

/** Lanza ErrorBloqueo si la respuesta indica que la tienda bloqueó el pedido. */
export function verificarBloqueo(urlPedida, urlFinal, estado) {
  // 418 lo usan algunos antibots para rechazar clientes automatizados.
  if (estado === 403 || estado === 418 || estado === 429) throw new ErrorBloqueo(`Bloqueado por la tienda (HTTP ${estado})`);
  if (urlFinal && urlFinal !== urlPedida && RE_PAGINA_BLOQUEO.test(new URL(urlFinal).pathname)) {
    throw new ErrorBloqueo(`Bloqueado por la tienda (anti-bot): redirigió a ${new URL(urlFinal).pathname}`);
  }
}
