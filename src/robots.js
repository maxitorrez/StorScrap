// Interpreta robots.txt para respetar lo que la tienda permite rastrear.

function patronARegex(patron) {
  const anclado = patron.endsWith('$');
  const cuerpo = (anclado ? patron.slice(0, -1) : patron)
    .split('*')
    .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp('^' + cuerpo + (anclado ? '$' : ''));
}

function parsearGrupos(contenido) {
  const grupos = [];
  const sitemaps = [];
  let actual = null;
  let leyendoAgentes = false;
  for (const linea of String(contenido ?? '').split(/\r?\n/)) {
    const limpia = linea.replace(/#.*/, '').trim();
    const sep = limpia.indexOf(':');
    if (sep === -1) continue;
    const clave = limpia.slice(0, sep).trim().toLowerCase();
    const valor = limpia.slice(sep + 1).trim();
    if (clave === 'sitemap') {
      if (valor) sitemaps.push(valor);
    } else if (clave === 'user-agent') {
      if (!leyendoAgentes) {
        actual = { agentes: [], reglas: [], crawlDelay: null };
        grupos.push(actual);
      }
      actual.agentes.push(valor.toLowerCase());
      leyendoAgentes = true;
    } else if (actual) {
      leyendoAgentes = false;
      if ((clave === 'allow' || clave === 'disallow') && valor) {
        actual.reglas.push({ permitir: clave === 'allow', longitud: valor.length, regex: patronARegex(valor) });
      } else if (clave === 'crawl-delay') {
        const n = Number(valor);
        if (Number.isFinite(n) && n >= 0) actual.crawlDelay = n;
      }
    }
  }
  return { grupos, sitemaps };
}

/**
 * @param {string|null} contenido texto de robots.txt
 * @param {string} agente User-Agent de StorScrap
 */
export function parsearRobots(contenido, agente) {
  const { grupos, sitemaps } = parsearGrupos(contenido);
  const ua = String(agente).toLowerCase();
  let elegido = null;
  let mejor = -1;
  for (const g of grupos) {
    for (const a of g.agentes) {
      const largo = a === '*' ? 0 : ua.includes(a) ? a.length : -1;
      if (largo > mejor) {
        mejor = largo;
        elegido = g;
      }
    }
  }
  const reglas = elegido?.reglas ?? [];
  return {
    crawlDelay: elegido?.crawlDelay ?? null,
    sitemaps,
    permitido(ruta) {
      let ganadora = null;
      for (const r of reglas) {
        if (!r.regex.test(ruta)) continue;
        if (!ganadora || r.longitud > ganadora.longitud || (r.longitud === ganadora.longitud && r.permitir)) ganadora = r;
      }
      return ganadora ? ganadora.permitir : true;
    },
  };
}
