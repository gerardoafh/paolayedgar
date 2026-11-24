import test from 'node:test';
import assert from 'node:assert/strict';
import { planificarMesas, aplicarCambioMesa, CONFIG_MESAS, PADRES } from '../lib/mesas.js';
import { validarConfirmacion } from '../lib/confirmaciones.js';
function grupo(id, cantidad, relacion, mesa = null) {
  return Array.from({ length: cantidad }, (_, i) => ({ id: `${id}-${i}`, confirmacion_id: id, nombre: `Invitado ${id} ${i}`, posicion: i, relacion, mesa, fecha_confirmacion: '2026-10-19', integrantes: [] }));
}
test('el plano oficial suma 22 mesas y 226 lugares sin reducir cupos previos', () => {
  assert.equal(CONFIG_MESAS.length, 22);
  for (const [c,n] of [[16,3],[8,6],[9,2],[11,2],[10,9]]) assert.equal(CONFIG_MESAS.filter(m=>m.capacidad===c).length,n);
  assert.equal(CONFIG_MESAS.reduce((s, m) => s + m.capacidad, 0), 226);
  for(const m of CONFIG_MESAS.filter(m=>m.numero<=21)) assert(m.capacidad >= (m.numero<3?16:m.numero<=13?8:10));
  const familia=grupo('imperial',16,'Amigos de ambos');
  const plan=planificarMesas(aplicarCambioMesa(familia,{id:familia[0].id,mesa:22,grupo:true}));
  assert.equal(plan.mesas[21].ocupados,16);
  assert.equal(plan.mesas[21].reservados,0);
});
test('reserva a cada pareja de papás en su imperial y reconoce acentos', () => {
  const plan = planificarMesas(PADRES.map((p, i) => ({ id: `${i}`, nombre: p.nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, ''), confirmacion_id: 'padres', relacion: 'Familiares de ambos' })));
  assert.deepEqual(plan.asignaciones.map(p => p.mesa), [1, 1, 2, 2]);
  assert.equal(plan.mesas[0].ocupados, 2);
  assert.equal(plan.mesas[1].reservados, 0);
});
test('mantiene hermanos, parejas e hijos juntos por lado y desborda sin exceder capacidad', () => {
  const plan = planificarMesas([...grupo('a', 8, 'Hermanos de la novia'), ...grupo('b', 8, 'Hermanos de la novia'), ...grupo('c', 5, 'Hermanos del novio')]);
  const mesaA = plan.asignaciones.find(p => p.id === 'a-0').mesa;
  const mesaB = plan.asignaciones.find(p => p.id === 'b-0').mesa;
  assert.equal(mesaA, 1);
  assert(mesaB > 2);
  assert.equal(plan.asignaciones.find(p => p.id === 'c-0').mesa, 2);
  for (const g of ['a', 'b', 'c']) assert.equal(new Set(plan.asignaciones.filter(p => p.id.startsWith(g + '-')).map(p => p.mesa)).size, 1);
  assert(plan.mesas.every(m => m.ocupados + m.reservados <= m.capacidad));
});
test('no mezcla lados, conserva mesas previas y no asigna grupos que no caben', () => {
  const plan = planificarMesas([...grupo('a', 6, 'Familiares de la novia', 14), ...grupo('b', 3, 'Familiares del novio'), ...grupo('grande', 17, 'Amigos de la novia')]);
  assert(plan.asignaciones.filter(p => p.id.startsWith('a-')).every(p => p.mesa === 14));
  assert.notEqual(plan.asignaciones.find(p => p.id === 'b-0').mesa, 14);
  assert.equal(plan.pendientes.length, 17);
});
test('con sobrecupo jamás crea mesas extra ni supera capacidades', () => {
  const entradas = Array.from({ length: 40 }, (_, i) => grupo(`familia${i}`, 8, 'Familiares de la novia')).flat();
  const plan = planificarMesas(entradas);
  assert.equal(plan.mesas.length, 22);
  assert(plan.mesas.every(m => m.ocupados + m.reservados <= m.capacidad));
  assert(plan.pendientes.length > 0);
});
test('las pruebas no consumen lugares y hermanos exigen parentescos explícitos', () => {
  const plan = planificarMesas([{ id: 'test', nombre: 'PRUEBA TECNICA', confirmacion_id: 't', relacion: 'Amigos de ambos' }]);
  assert.equal(plan.asignaciones[0].mesa, null);
  const base = { id: 'f6ff9981-4789-4aa6-899e-4d824f09d432', nombres: 'Hermano Uno\nPareja Uno\nHijo Uno', relacion: 'Hermanos de la novia', telefono: '528119831332' };
  assert.throws(() => validarConfirmacion(base));
  const valid = validarConfirmacion({ ...base, integrantes: [{ nombre: 'Hermano Uno', parentesco: 'Hermano/a' }, { nombre: 'Pareja Uno', parentesco: 'Pareja' }, { nombre: 'Hijo Uno', parentesco: 'Hijo/a' }] });
  assert.equal(valid.integrantes.length, 3);
});

test('mueve una persona o toda su familia y conserva los cambios al recibir confirmaciones', () => {
  const familia = grupo('familia', 3, 'Familiares de la novia', 3);
  const otro = grupo('otro', 2, 'Familiares del novio', 4);
  let pases = aplicarCambioMesa([...familia, ...otro], { id: 'familia-0', mesa: 4, grupo: false });
  let plan = planificarMesas(pases);
  assert.equal(plan.asignaciones.find(p => p.id === 'familia-0').mesa, 4);
  assert(plan.asignaciones.filter(p => p.id.startsWith('otro')).every(p => p.mesa === 4));
  assert(plan.asignaciones.filter(p => ['familia-1', 'familia-2'].includes(p.id)).every(p => p.mesa === 3));
  pases = aplicarCambioMesa(pases, { id: 'familia-0', mesa: 14, grupo: true });
  plan = planificarMesas([...pases, ...grupo('nuevo', 2, 'Familiares de la novia')]);
  assert(plan.asignaciones.filter(p => p.id.startsWith('familia')).every(p => p.mesa === 14));
  assert(plan.mesas.every(m => m.disponibles >= 0));
});

test('rechaza sobrecupo, mesas inexistentes y pases retirados antes de guardar', () => {
  const pases = [...grupo('llena', 8, 'Amigos de la novia', 3), ...grupo('familia', 3, 'Amigos de la novia', 4)];
  assert.throws(() => aplicarCambioMesa(pases, { id: 'familia-0', mesa: 3, grupo: true }), /0 lugares libres/);
  assert.throws(() => aplicarCambioMesa(pases, { id: 'familia-0', mesa: 23, grupo: false }), /mesa válida/);
  assert.throws(() => aplicarCambioMesa(pases, { id: 'retirado', mesa: 4, grupo: false }), /no está activo/);
  assert.equal(pases[8].mesa_manual, undefined);
});

test('mueve a los papás sin duplicar sus reservas y limita lugares en imperiales', () => {
  const padre = { ...grupo('papa', 1, 'Familiares de la novia', 1)[0], nombre: PADRES[0].nombre };
  const pases = aplicarCambioMesa([padre], { id: padre.id, mesa: 14, grupo: false });
  const plan = planificarMesas(pases);
  assert.equal(plan.mesas[0].reservados, 1);
  assert.equal(plan.mesas[13].ocupados, 1);
  assert.equal(plan.asignaciones.find(p => p.id === padre.id).mesa, 14);
  assert.throws(() => aplicarCambioMesa([...grupo('ocupa', 14, 'Hermanos de la novia', 1), ...grupo('otra', 1, 'Amigos de ambos', 3)], { id: 'otra-0', mesa: 1, grupo: false }), /0 lugares libres/);
});
