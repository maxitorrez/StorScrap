// Membresías de StorScrap: única fuente de verdad para el servidor y la web.

export const PLANES = [
  {
    id: 'basico',
    nombre: 'Básico',
    precio: 15,
    limite: 100,
    beneficios: ['Hasta 100 productos por extracción', 'Nombre, precio, stock e imágenes', 'Exportación a CSV'],
  },
  {
    id: 'profesional',
    nombre: 'Profesional',
    precio: 50,
    limite: 500,
    destacado: true,
    beneficios: ['Hasta 500 productos por extracción', 'Variantes, SKU y marca', 'Exportación a CSV y JSON', 'Historial de precios'],
  },
  {
    id: 'empresa',
    nombre: 'Empresa',
    precio: 100,
    limite: 1200,
    beneficios: ['Hasta 1.200 productos por extracción', 'Todos los campos del catálogo', 'Exportación a CSV y JSON', 'Historial de precios', 'Soporte prioritario'],
  },
];
