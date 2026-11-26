import { createHash } from 'node:crypto';

export const normalizarNombre = nombre => nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
export const PADRES = [
  { nombre: 'Irma Hernández Guadarrama', mesa: 1 },
  { nombre: 'Gerardo Flores Santos', mesa: 1 },
  { nombre: 'Juana María del Toro Lechuga', mesa: 2 },
  { nombre: 'Francisco Aguillón Armendáriz', mesa: 2 }
];
// Cupos impresos del plano oficial: 3x16, 6x8, 2x9, 2x11 y 9x10.
// Conserva los números actuales; la tercera imperial se incorpora como mesa 22.
export const CONFIG_MESAS = Array.from({ length: 22 }, (_, i) => ({
  numero: i + 1, capacidad: i < 2 || i === 21 ? 16 : i < 8 ? 8 : i < 10 ? 9 : i < 12 ? 11 : 10,
  tipo: i < 2 || i === 21 ? 'Imperial' : 'Estándar',
  categoria: i === 0 ? 'Familia directa de la novia' : i === 1 ? 'Familia directa del novio' : null
}));
const categoriaGrupo = relacion => relacion === 'Hermanos de la novia' ? 'Familia directa de la novia'
  : relacion === 'Hermanos del novio' ? 'Familia directa del novio' : relacion;

export function planificarMesas(pases, configuracion = CONFIG_MESAS) {
  const padres = configuracion.flatMap(m => (m.padres || PADRES.filter(p=>p.mesa===m.numero).map(p=>p.nombre)).map(nombre=>({nombre,mesa:m.numero})));
  const mesas = configuracion.map(m => ({ ...m, invitados: [], ocupados: 0, reservados: padres.filter(p=>p.mesa===m.numero).length }));
  const asignaciones = [], pendientes = [], grupos = new Map(), fijos = [], padresVistos = new Set();
  const prueba = nombre => /^prueba\b/.test(normalizarNombre(nombre));
  for (const padre of padres) mesas.find(m=>m.numero===padre.mesa).invitados.push({ nombre: padre.nombre, reservado: true, parentesco: 'Padre / madre' });
  for (const pase of pases) {
    if (prueba(pase.nombre)) { asignaciones.push({ id: pase.id, mesa: null }); continue; }
    if (pase.mesa_manual === 0) {
      asignaciones.push({id:pase.id,mesa:null});
      pendientes.push({nombre:pase.nombre,motivo:'Pendiente de mesa; no incluido en el acomodo definitivo.'}); continue;
    }
    const padre = padres.find(p => normalizarNombre(p.nombre) === normalizarNombre(pase.nombre));
    if (padre) {
      if (padresVistos.has(padre.nombre)) {
        pendientes.push({ nombre: pase.nombre, motivo: 'Nombre de padre o madre confirmado más de una vez; revisar registro.' });
        asignaciones.push({ id: pase.id, mesa: null }); continue;
      }
      padresVistos.add(padre.nombre);
      if (pase.mesa_manual && pase.mesa_manual !== padre.mesa) {
        mesas[padre.mesa - 1].invitados = mesas[padre.mesa - 1].invitados.filter(p => p.nombre !== padre.nombre);
        mesas[padre.mesa - 1].reservados--;
        fijos.push(pase); continue;
      }
      const item = mesas[padre.mesa - 1].invitados.find(p => normalizarNombre(p.nombre) === normalizarNombre(pase.nombre));
      if (item.reservado) { item.reservado = false; item.llego = Boolean(pase.fecha_entrada); item.id = pase.id; mesas[padre.mesa - 1].ocupados++; mesas[padre.mesa - 1].reservados--; }
      else { pendientes.push({ nombre: pase.nombre, motivo: 'Nombre de padre o madre confirmado más de una vez; revisar registro.' }); }
      asignaciones.push({ id: pase.id, mesa: padre.mesa }); continue;
    }
    if (pase.mesa_manual) { fijos.push(pase); continue; }
    const key = pase.confirmacion_id;
    if (!grupos.has(key)) grupos.set(key, { id: key, categoria: categoriaGrupo(pase.relacion), pases: [], fecha: pase.fecha_confirmacion });
    grupos.get(key).pases.push(pase);
  }
  const lista = [...grupos.values()].sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || a.id.localeCompare(b.id));
  const colocar = (grupo, mesa) => {
    mesa.categoria ||= grupo.categoria;
    for (const pase of grupo.pases) {
      const parentesco = pase.integrantes?.[pase.posicion]?.parentesco || '';
      mesa.invitados.push({ id: pase.id, nombre: pase.nombre, familia: grupo.id, parentesco, llego: Boolean(pase.fecha_entrada), reservado: false });
      mesa.ocupados++; asignaciones.push({ id: pase.id, mesa: mesa.numero });
    }
  };
  const cabe = (mesa, grupo) => mesa.capacidad - mesa.ocupados - mesa.reservados >= grupo.pases.length;
  // Los cambios del personal tienen prioridad y permanecen al confirmar nuevos invitados.
  for (const pase of fijos) {
    const mesa = mesas.find(m => m.numero === pase.mesa_manual);
    if (!mesa || !cabe(mesa, { pases: [pase] })) throw new Error('La mesa elegida no tiene lugares disponibles.');
    const categoria = categoriaGrupo(pase.relacion);
    mesa.manual = true;
    if (mesa.categoria && mesa.categoria !== categoria) mesa.categoria = 'Acomodo manual';
    colocar({ id: pase.confirmacion_id, categoria, pases: [pase] }, mesa);
  }
  const nuevos = [];
  // Mantiene las mesas de los grupos ya asignados antes de sentar a los nuevos.
  for (const grupo of lista) {
    const anterior = grupo.pases[0].mesa;
    const mesa = mesas.find(m => m.numero === anterior);
    if (mesa && grupo.pases.every(p => p.mesa === anterior) && (mesa.manual || !mesa.categoria || mesa.categoria === grupo.categoria) && cabe(mesa, grupo)) colocar(grupo, mesa);
    else nuevos.push(grupo);
  }
  for (const grupo of nuevos) {
    let opciones = mesas.filter(m => m.categoria === grupo.categoria && cabe(m, grupo));
    opciones.sort((a, b) => (a.numero < 3 ? -1 : b.numero < 3 ? 1 : (a.capacidad - a.ocupados - a.reservados) - (b.capacidad - b.ocupados - b.reservados)) || a.numero - b.numero);
    let mesa = opciones[0];
    if (!mesa) mesa = mesas.filter(m => !m.categoria && cabe(m, grupo)).sort((a, b) => a.capacidad - b.capacidad || a.numero - b.numero)[0];
    if (mesa) colocar(grupo, mesa);
    else for (const pase of grupo.pases) {
      asignaciones.push({ id: pase.id, mesa: null });
      pendientes.push({ nombre: pase.nombre, relacion: grupo.categoria, motivo: 'No hay una mesa con espacio para sentar junto a todo el grupo. Requiere acomodo manual.' });
    }
  }
  for (const mesa of mesas) mesa.disponibles = mesa.capacidad - mesa.ocupados - mesa.reservados;
  return { mesas, asignaciones, pendientes, capacidad: configuracion.reduce((n,m) => n+m.capacidad,0) };
}

export async function prepararMesas(sql) {
  await sql`ALTER TABLE pases_boda ADD COLUMN IF NOT EXISTS mesa SMALLINT`;
  await sql`ALTER TABLE pases_boda ADD COLUMN IF NOT EXISTS mesa_manual SMALLINT`;
  await sql`ALTER TABLE confirmaciones_boda ADD COLUMN IF NOT EXISTS integrantes JSONB NOT NULL DEFAULT '[]'::jsonb`;
  await sql`CREATE TABLE IF NOT EXISTS control_mesas_boda (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 0)`;
  await sql`INSERT INTO control_mesas_boda (id) VALUES (1) ON CONFLICT (id) DO NOTHING`;
}

export async function obtenerConfiguracionMesas(sql) {
  await sql`CREATE TABLE IF NOT EXISTS configuracion_mesas_boda (id INTEGER PRIMARY KEY, mesas JSONB NOT NULL)`;
  const rows=await sql`SELECT mesas FROM configuracion_mesas_boda WHERE id=1`;
  return rows[0]?.mesas || CONFIG_MESAS;
}

export function aplicarCambioMesa(pases, cambio, configuracion = CONFIG_MESAS) {
  const error = mensaje => Object.assign(new Error(mensaje), { status: 409 });
  if (!cambio || !Number.isInteger(cambio.mesa) || !configuracion.some(m => m.numero === cambio.mesa)) throw error('Selecciona una mesa válida.');
  const persona = pases.find(p => p.id === cambio.id);
  if (!persona) throw error('El pase ya no está activo. Actualiza la lista.');
  const seleccionados = pases.filter(p => cambio.grupo ? p.confirmacion_id === persona.confirmacion_id : p.id === persona.id);
  if (seleccionados.some(p => /^prueba\b/.test(normalizarNombre(p.nombre)))) throw error('Los pases de prueba no ocupan mesas.');
  const plan = planificarMesas(pases,configuracion);
  const mesa = plan.mesas.find(m => m.numero === cambio.mesa);
  const asignados = new Map(plan.asignaciones.map(p => [p.id, p.mesa]));
  const adicionales = seleccionados.filter(p => asignados.get(p.id) !== cambio.mesa).length;
  if (adicionales > mesa.disponibles) throw error(`La mesa tiene ${mesa.disponibles} lugares libres y este cambio necesita ${adicionales}. Elige otra mesa o mueve solo a esta persona.`);
  const ids = new Set(seleccionados.map(p => p.id));
  return pases.map(p => ids.has(p.id) ? { ...p, mesa: cambio.mesa, mesa_manual: cambio.mesa } : p);
}

export function simularCambioMesa(pases, cambio, configuracion = CONFIG_MESAS) {
  const nuevos = aplicarCambioMesa(pases, cambio, configuracion);
  const plan = planificarMesas(nuevos,configuracion);
  const asignaciones = new Map(plan.asignaciones.map(p => [p.id, p.mesa]));
  const seleccion = pases.find(p => p.id === cambio.id);
  const seleccionados = pases.filter(p => cambio.grupo ? p.confirmacion_id === seleccion.confirmacion_id : p.id === seleccion.id);
  if (seleccionados.some(p => asignaciones.get(p.id) !== cambio.mesa)) {
    throw Object.assign(new Error('No se puede mover a todos a esa mesa. Revisa los registros duplicados o elige un cambio individual.'), { status: 409 });
  }
  const ids = new Set(seleccionados.map(p => p.id));
  const movimientos = pases.flatMap(p => {
    const desde = p.mesa || null;
    const hasta = asignaciones.get(p.id) || null;
    return desde !== hasta ? [{ id: p.id, nombre: p.nombre, desde, hasta, adicional: !ids.has(p.id) }] : [];
  });
  const afectadas = new Set(movimientos.flatMap(m => [m.desde, m.hasta]));
  const antes = new Map();
  for (const p of pases) if (p.mesa) antes.set(p.mesa, (antes.get(p.mesa) || 0) + 1);
  const mesas = plan.mesas.filter(m => afectadas.has(m.numero)).map(m => ({
    numero: m.numero, texto: etiquetaMesa(m.numero,configuracion), antes: antes.get(m.numero) || 0,
    despues: m.ocupados, capacidad: m.capacidad, disponibles: m.disponibles, reservados: m.reservados
  }));
  const huella = createHash('sha256').update(JSON.stringify([
    cambio.id, cambio.mesa, cambio.grupo, [...ids].sort(),
    movimientos.map(m => [m.id, m.desde, m.hasta]).sort((a, b) => a[0].localeCompare(b[0])), mesas
  ])).digest('hex');
  return { pases: nuevos, plan, previa: { movimientos, mesas, huella } };
}

export async function leerPasesMesas(sql) {
  return sql`SELECT p.id, p.nombre, p.posicion, p.confirmacion_id, p.mesa, p.mesa_manual,
    c.relacion, c.fecha_confirmacion, c.integrantes,
    to_jsonb(p)->>'fecha_entrada' AS fecha_entrada
    FROM pases_boda p JOIN confirmaciones_boda c ON c.id = p.confirmacion_id
    WHERE p.activo = TRUE ORDER BY c.fecha_confirmacion, c.id, p.posicion`;
}

export async function previsualizarCambioMesa(sql, cambio) {
  return simularCambioMesa(await leerPasesMesas(sql), cambio, await obtenerConfiguracionMesas(sql)).previa;
}

export async function prepararHistorialMesas(sql) {
  await sql`CREATE TABLE IF NOT EXISTS movimientos_mesas_boda (
    revision INTEGER PRIMARY KEY, fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(), personas JSONB NOT NULL
  )`;
}

export function detalleMovimiento(pases, movimientos) {
  const grupos = new Map();
  const cambios = new Map(movimientos.map(m => [m.id, m]));
  for (const p of pases) {
    if (!grupos.has(p.confirmacion_id)) grupos.set(p.confirmacion_id, []);
    grupos.get(p.confirmacion_id).push(p);
  }
  const afectados = new Set(pases.filter(p => cambios.has(p.id)).map(p => p.confirmacion_id));
  return [...afectados].flatMap(grupo => {
    const personas = grupos.get(grupo).filter(p => !/^prueba\b/.test(normalizarNombre(p.nombre)));
    return personas.map((p, i) => ({
      id: p.id, principal: personas[0].nombre, nombre: p.nombre, rol: i === 0 ? 'Principal' : 'Acompañante',
      relacion: p.relacion, desde: p.mesa ?? null, hasta: cambios.has(p.id) ? cambios.get(p.id).hasta : p.mesa ?? null,
      estado: cambios.has(p.id) ? (cambios.get(p.id).adicional ? 'Ajuste adicional' : 'Movimiento aplicado') : 'Sin cambio'
    }));
  });
}

export async function actualizarMesas(sql, cambio = null) {
  await prepararMesas(sql);
  await prepararHistorialMesas(sql);
  for (let intento = 0; intento < 6; intento++) {
    const [version] = await sql`SELECT revision FROM control_mesas_boda WHERE id = 1`;
    const configuracion = await obtenerConfiguracionMesas(sql);
    let pases = await leerPasesMesas(sql);
    const simulacion = cambio && simularCambioMesa(pases, cambio,configuracion);
    if (cambio?.huella && cambio.huella !== simulacion.previa.huella) {
      throw Object.assign(new Error('El acomodo cambió. Actualiza la lista y vuelve a generar la vista previa.'), { status: 409 });
    }
    const historial = simulacion ? detalleMovimiento(pases, simulacion.previa.movimientos) : [];
    if (simulacion) pases = simulacion.pases;
    const plan = simulacion?.plan || planificarMesas(pases,configuracion);
    const manuales = new Map(pases.map(p => [p.id, p.mesa_manual ?? null]));
    // El cambio de revisión y las asignaciones se aplican juntos. Si otro proceso ganó,
    // vuelve a leer los lugares para no sobrepasar la capacidad por confirmaciones simultáneas.
    const cambiosJson = JSON.stringify(plan.asignaciones.map(p => ({ ...p, mesa_manual: manuales.get(p.id) })));
    const result = await sql`WITH permiso AS (
      UPDATE control_mesas_boda SET revision = revision + 1 WHERE id = 1 AND revision = ${version.revision} RETURNING revision
    ), cambios AS (
      SELECT * FROM jsonb_to_recordset(${cambiosJson}::jsonb) AS a(id UUID, mesa SMALLINT, mesa_manual SMALLINT)
    ), aplicados AS (
      UPDATE pases_boda p SET mesa = cambios.mesa, mesa_manual = cambios.mesa_manual FROM cambios
      WHERE p.id = cambios.id AND p.activo = TRUE AND EXISTS (SELECT 1 FROM permiso) RETURNING p.id
    ), registrado AS (
      INSERT INTO movimientos_mesas_boda (revision, personas)
      SELECT revision, ${JSON.stringify(historial)}::jsonb FROM permiso WHERE ${historial.length > 0}
    ) SELECT revision FROM permiso`;
    if (result.length) return plan;
  }
  throw new Error('El acomodo se está actualizando. Intenta de nuevo.');
}

export const etiquetaMesa = (numero, configuracion = CONFIG_MESAS) => configuracion.find(m=>m.numero===numero)?.nombre ||
  (numero ? numero <= 2 ? `Imperial ${numero} · Familia ${numero === 1 ? 'de la novia' : 'del novio'}` : numero === 22 ? 'Imperial 3 · Mesa 22' : `Mesa ${numero}` : 'Mesa por asignar');
