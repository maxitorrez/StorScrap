// StorScrap — interfaz. Todo dato de la tienda se inserta con textContent (nunca innerHTML).

const $ = (sel) => document.querySelector(sel);
const el = (etiqueta, clase, texto) => {
  const n = document.createElement(etiqueta);
  if (clase) n.className = clase;
  if (texto != null) n.textContent = texto;
  return n;
};

const ui = {
  form: $('#formulario'),
  input: $('#url-tienda'),
  navegador: $('#navegador'),
  error: $('#error-url'),
  boton: $('#boton-extraer'),
  progreso: $('#progreso'),
  cargando: $('#cargando'),
  titulo: $('#estado-titulo'),
  detalle: $('#estado-detalle'),
  contador: $('#contador'),
  barra: $('#barra'),
  galeria: $('#galeria'),
  resultados: $('#resultados'),
  resumen: $('#resumen'),
  filas: $('#filas'),
  muroTexto: $('#muro-texto'),
  modal: $('#modal-planes'),
  planes: $('#planes'),
  aviso: $('#aviso-pago'),
};

let config = { planes: [], vistaPrevia: { maxProductos: 24, visibles: 6 } };
let sesion = null;

const FILAS_BLOQUEADAS = 6; // filas difuminadas que se muestran bajo el muro de membresía
const ETIQUETA_STOCK ={ en_stock: 'En stock', agotado: 'Agotado', preventa: 'Preventa', desconocido: 'Sin dato' };
const METODO = { shopify: 'catálogo Shopify', jsonld: 'datos estructurados de la tienda' };

function formatearPrecio(precio, moneda) {
  if (precio == null) return '—';
  try {
    if (moneda) return new Intl.NumberFormat('es-AR', { style: 'currency', currency: moneda }).format(precio);
  } catch {
    // moneda desconocida: cae al formato numérico
  }
  return '$ ' + new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 }).format(precio);
}

function imagen(src, clase = '') {
  if (!src) return el('span', 'sin-imagen ' + clase);
  const img = el('img', clase);
  img.src = src;
  img.alt = '';
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  img.decoding = 'async';
  img.addEventListener('error', () => img.replaceWith(el('span', 'sin-imagen ' + clase)), { once: true });
  return img;
}

/* ---------- Formulario ---------- */

function mostrarError(mensaje) {
  ui.error.textContent = mensaje;
  ui.error.hidden = false;
  ui.input.setAttribute('aria-invalid', 'true');
}

function limpiarError() {
  ui.error.hidden = true;
  ui.input.removeAttribute('aria-invalid');
}

document.querySelectorAll('[data-ejemplo]').forEach((chip) =>
  chip.addEventListener('click', () => {
    ui.input.value = chip.dataset.ejemplo;
    limpiarError();
    ui.input.focus();
  }),
);

ui.input.addEventListener('input', limpiarError);

ui.form.addEventListener('submit', (e) => {
  e.preventDefault();
  const valor = ui.input.value.trim();
  if (!valor) return mostrarError('Pegá la dirección de la tienda. Por ejemplo: https://www.tienda.com');
  if (/\s/.test(valor) || !/\./.test(valor)) return mostrarError('Eso no parece una dirección web. Debe verse como https://www.tienda.com');
  limpiarError();
  iniciar(valor, ui.navegador.checked);
});

$('#nueva-busqueda').addEventListener('click', () => {
  ui.form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  ui.input.select();
  ui.input.focus();
});

/* ---------- Extracción en vivo ---------- */

function iniciar(url, conNavegador) {
  sesion?.cancelar();
  ui.galeria.replaceChildren();
  ui.filas.replaceChildren();
  ui.resultados.hidden = true;
  ui.progreso.hidden = false;
  ui.cargando.classList.remove('terminado');
  ui.titulo.textContent = 'Conectando con la tienda…';
  ui.detalle.textContent = conNavegador ? 'Abriendo la tienda en un navegador. Puede tardar un poco más.' : 'Esto puede tardar unos segundos.';
  ui.contador.textContent = '0';
  ui.barra.style.width = '0';
  ui.boton.disabled = true;
  ui.boton.textContent = 'Extrayendo…';
  ui.progreso.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const max = config.vistaPrevia.maxProductos;
  const cola = [];
  let mostrados = 0;
  let ocultos = 0;
  let fin = null;
  let cerrado = false;

  const fuente = new EventSource(`/api/scrape?url=${encodeURIComponent(url)}&navegador=${conNavegador ? 1 : 0}`);
  const cerrar = () => {
    cerrado = true;
    fuente.close();
  };

  fuente.addEventListener('inicio', (e) => {
    const d = JSON.parse(e.data);
    ui.titulo.textContent = `Extrayendo productos de ${new URL(d.tienda).hostname}…`;
    ui.detalle.textContent = `Leyendo el ${METODO[d.metodo] ?? d.metodo}.`;
  });
  fuente.addEventListener('progreso', (e) => {
    ui.detalle.textContent = JSON.parse(e.data).mensaje;
  });
  fuente.addEventListener('producto', (e) => cola.push(JSON.parse(e.data)));
  fuente.addEventListener('fin', (e) => {
    fin = JSON.parse(e.data);
    cerrar();
  });
  fuente.addEventListener('fallo', (e) => {
    cerrar();
    terminar();
    ui.progreso.hidden = true;
    mostrarError(JSON.parse(e.data).mensaje);
    ui.input.focus();
  });
  fuente.onerror = () => {
    if (cerrado) return;
    cerrar();
    fin = fin ?? { productos: mostrados + cola.length, mensaje: 'Se perdió la conexión con el servidor.', conexionPerdida: true };
  };

  // Los productos se revelan de a uno para que el cliente vea el avance.
  const temporizador = setInterval(() => {
    const p = cola.shift();
    if (p) {
      agregarAGaleria(p);
      if (p.bloqueado) ocultos++;
      if (!p.bloqueado || ocultos <= FILAS_BLOQUEADAS) ui.filas.append(fila(p));
      mostrados++;
      ui.contador.textContent = String(mostrados);
      ui.barra.style.width = `${Math.min(100, (mostrados / max) * 100)}%`;
    } else if (fin) {
      clearInterval(temporizador);
      finalizar(fin, mostrados);
    }
  }, 110);

  function terminar() {
    clearInterval(temporizador);
    ui.boton.disabled = false;
    ui.boton.textContent = 'Extraer catálogo';
  }

  sesion = {
    cancelar() {
      cerrar();
      terminar();
    },
  };

  function finalizar(datos, total) {
    terminar();
    ui.cargando.classList.add('terminado');
    if (!total) {
      ui.progreso.hidden = true;
      mostrarError(
        datos.bloqueada
          ? 'Esta tienda bloquea el acceso automatizado, así que no podemos leer su catálogo. Probá con otra tienda.'
          : datos.mensaje ?? 'No encontramos productos en esa dirección. Probá con la página principal de la tienda o activá la opción de JavaScript.',
      );
      return;
    }
    ui.titulo.textContent = `Listo: ${total} productos en la vista previa`;
    ui.detalle.textContent = datos.conexionPerdida ? datos.mensaje : 'Las imágenes se muestran difuminadas en la vista previa.';
    const visibles = Math.min(total, config.vistaPrevia.visibles);
    ui.resumen.textContent = datos.limiteAlcanzado
      ? `Mostramos ${visibles} de los primeros ${total} productos. La tienda tiene más: la vista previa gratuita llega hasta ${max}.`
      : `Mostramos ${visibles} de ${total} productos encontrados.`;
    // Relleno para que el muro de membresía siempre tenga filas bloqueadas debajo.
    for (let i = ui.filas.querySelectorAll('.bloqueada').length; i < FILAS_BLOQUEADAS; i++) {
      ui.filas.append(fila({ bloqueado: true, nombre: 'Producto ••••••', imagen: null }));
    }
    const masTexto = datos.limiteAlcanzado ? `${ocultos} productos más (y el resto del catálogo)` : `${ocultos} productos más`;
    ui.muroTexto.textContent = `Estás viendo ${visibles} productos. Hay ${ocultos ? masTexto : 'más datos'} bloqueados: con una membresía obtenés el catálogo completo (hasta ${config.planes.at(-1)?.limite?.toLocaleString('es-AR') ?? '1.200'} productos), con precios, stock y variantes, y lo descargás en CSV o JSON.`;
    ui.resultados.hidden = false;
    ui.resultados.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function agregarAGaleria(p) {
  const item = el('div', 'galeria__item');
  if (p.imagen) item.append(imagen(p.imagen));
  ui.galeria.append(item);
}

function fila(p) {
  const tr = el('tr', 'fila-producto' + (p.bloqueado ? ' bloqueada' : ''));
  if (p.bloqueado) tr.setAttribute('aria-label', 'Producto bloqueado: requiere membresía');
  const celdaProducto = el('td');
  const producto = el('div', 'producto');
  producto.append(imagen(p.imagen), el('span', 'producto__nombre', p.nombre || '—'));
  celdaProducto.append(producto);

  const marca = el('td', null, p.bloqueado ? '•••••• / ••••••' : [p.marca, p.categoria].filter(Boolean).join(' / ') || '—');
  const precio = el('td', 'precio', p.bloqueado ? '$ •••••' : formatearPrecio(p.precio, p.moneda));
  const stock = el('td');
  const disp = p.bloqueado ? 'desconocido' : p.disponibilidad;
  stock.append(el('span', `estado estado--${disp}`, p.bloqueado ? '•••••' : ETIQUETA_STOCK[disp] ?? 'Sin dato'));
  const variantes = el('td', null, p.bloqueado ? '•' : String(p.variantes ?? 0));
  tr.append(celdaProducto, marca, precio, stock, variantes);
  return tr;
}

/* ---------- Membresías ---------- */

function renderPlanes() {
  ui.planes.replaceChildren(
    ...config.planes.map((plan) => {
      const tarjeta = el('article', 'plan' + (plan.destacado ? ' plan--destacado' : ''));
      tarjeta.dataset.plan = plan.id;
      if (plan.destacado) tarjeta.append(el('span', 'plan__cinta', 'Más elegido'));
      const precio = el('p', 'plan__precio');
      precio.append(el('span', 'plan__monto', `$${plan.precio}`), el('span', 'plan__moneda', 'USD / USDT'));
      const lista = el('ul', 'plan__beneficios');
      lista.append(...plan.beneficios.map((b) => el('li', null, b)));
      const boton = el('button', 'boton ' + (plan.destacado ? 'boton--dorado' : 'boton--primario') + ' boton--grande', `Elegir ${plan.nombre}`);
      boton.type = 'button';
      boton.addEventListener('click', () => {
        ui.aviso.textContent = `Elegiste el plan ${plan.nombre} (hasta ${plan.limite.toLocaleString('es-AR')} productos por $${plan.precio}). El pago en línea con USD o USDT se habilitará próximamente.`;
        ui.aviso.hidden = false;
      });
      tarjeta.append(
        el('h3', 'plan__nombre', plan.nombre),
        precio,
        el('p', 'plan__limite', `Hasta ${plan.limite.toLocaleString('es-AR')} productos`),
        lista,
        boton,
      );
      return tarjeta;
    }),
  );
}

function abrirPlanes() {
  ui.aviso.hidden = true;
  ui.modal.showModal();
}

document.querySelectorAll('[data-abrir-planes]').forEach((b) => b.addEventListener('click', abrirPlanes));
ui.modal.querySelector('[data-cerrar]').addEventListener('click', () => ui.modal.close());
ui.modal.addEventListener('click', (e) => {
  if (e.target === ui.modal) ui.modal.close(); // clic en el fondo
});

fetch('/api/planes')
  .then((r) => r.json())
  .then((datos) => {
    config = datos;
    document.querySelectorAll('[data-vp-max]').forEach((n) => (n.textContent = String(datos.vistaPrevia.maxProductos)));
    renderPlanes();
  })
  .catch(() => {
    ui.planes.replaceChildren(el('p', null, 'No se pudieron cargar las membresías. Recargá la página.'));
  });
