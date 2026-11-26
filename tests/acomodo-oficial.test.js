import test from 'node:test';
import assert from 'node:assert/strict';
import { prepararAcomodoOficial } from '../lib/acomodo-oficial.js';
import { planificarMesas, etiquetaMesa } from '../lib/mesas.js';

const fuente = () => Array.from({length:22},(_,i)=>({numero:i+1,nombre:i===21?'Imperial 3':`Mesa ${i+1}`,capacidad:8,personas:[]}));
test('importa cantidades reales, reservas en su mesa y retiene sin mesa a los ausentes',()=>{
  const mesas=fuente();mesas[21].personas=[{nombre:'Francisco Aguillón Armendáriz',lugares:1}];
  mesas[2].personas=[{nombre:'Christopher',lugares:2}];
  const pases=[{id:'a',nombre:'Christopher',confirmacion_id:'grupo'},{id:'b',nombre:'Christopher',confirmacion_id:'grupo'},{id:'c',nombre:'Ausente',confirmacion_id:'otro'}];
  const r=prepararAcomodoOficial(mesas,pases), map=new Map(r.cambios.map(p=>[p.id,p.mesa]));
  const plan=planificarMesas(pases.map(p=>({...p,mesa:map.get(p.id),mesa_manual:map.get(p.id)??0})),r.configuracion);
  assert.equal(plan.mesas[21].reservados,1);assert.equal(plan.mesas[1].reservados,0);
  assert.equal(map.get('c'),null);assert.equal(plan.pendientes.length,1);
  assert.equal(plan.mesas[2].ocupados,2);assert.equal(plan.capacidad,176);
  assert.equal(etiquetaMesa(22,r.configuracion),'Imperial 3');
});
test('rechaza cupos, personas desconocidas y coincidencias ambiguas entre grupos',()=>{
  const mesas=fuente();mesas[0].personas=[{nombre:'Otro nombre',lugares:1}];
  assert.throws(()=>prepararAcomodoOficial(mesas,[]),/Revisar/);
  mesas[0].personas=[{nombre:'Mismo nombre',lugares:2}];
  assert.throws(()=>prepararAcomodoOficial(mesas,[{id:'a',nombre:'Mismo nombre',confirmacion_id:'a'},{id:'b',nombre:'Mismo nombre',confirmacion_id:'b'}]),/grupos diferentes/);
  mesas[0].capacidad=1;mesas[0].personas=[{nombre:'Christopher',lugares:2}];
  assert.throws(()=>prepararAcomodoOficial(mesas,[{id:'a',nombre:'Christopher',confirmacion_id:'a'},{id:'b',nombre:'Christopher',confirmacion_id:'a'}]),/excede/);
});
