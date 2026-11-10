// Exportación de la base a CSV / JSON.

export const COLUMNAS_CSV = ['tienda', 'url', 'nombre', 'sku', 'marca', 'categoria', 'precio', 'moneda', 'disponibilidad', 'imagenes', 'variantes', 'ultima_vez'];

function celda(valor) {
  if (valor == null) return '';
  if (typeof valor === 'number') return String(valor);
  let s = Array.isArray(valor) && valor.every((v) => typeof v === 'string') ? valor.join(' | ') : typeof valor === 'object' ? JSON.stringify(valor) : String(valor);
  // Evita que Excel/Sheets interprete el texto como fórmula.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function aCsv(filas, columnas = COLUMNAS_CSV) {
  return [columnas.join(','), ...filas.map((f) => columnas.map((c) => celda(f[c])).join(','))].join('\r\n') + '\r\n';
}
