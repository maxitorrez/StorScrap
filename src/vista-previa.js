// Vista previa gratuita: qué parte del catálogo se muestra y qué se oculta.
// El ocultamiento se hace en el SERVIDOR: los datos bloqueados nunca llegan al navegador.

export const VISTA_PREVIA = { maxProductos: 24, visibles: 6 };

/** "Remera Azul" → "Rem•••••••" (conserva el inicio, oculta el resto). */
export function enmascarar(nombre) {
  if (typeof nombre !== 'string' || !nombre) return '';
  const conservar = nombre.length <= 3 ? 1 : 3;
  const resto = nombre.slice(conservar).replace(/\s+/g, '');
  return nombre.slice(0, conservar) + '•'.repeat(Math.min(resto.length, 12));
}

export function paraCliente(producto, indice, visibles = VISTA_PREVIA.visibles) {
  const imagen = producto.imagenes?.[0] ?? null;
  if (indice >= visibles) return { indice, bloqueado: true, imagen, nombre: enmascarar(producto.nombre) };
  return {
    indice,
    bloqueado: false,
    imagen,
    nombre: producto.nombre,
    marca: producto.marca ?? null,
    categoria: producto.categoria ?? null,
    precio: producto.precio ?? null,
    moneda: producto.moneda ?? null,
    disponibilidad: producto.disponibilidad ?? 'desconocido',
    variantes: producto.variantes?.length ?? 0,
  };
}
