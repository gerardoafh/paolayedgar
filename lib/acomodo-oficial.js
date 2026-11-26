import { createHash } from 'node:crypto';
import { normalizarNombre, PADRES } from './mesas.js';

const aliases = new Map([
  ['Luis Fco Aguillon','LUIS FRANCISCO AGUILLON DEL TORO'],
  ['Larissa Aguillon','Nahomi larissa aguillon'],
  ['JULIO CESAR AGUILION ARMENDARIZ','JULIO CESAR AGUILLON ARMENDARIZ']
].map(([a,b])=>[normalizarNombre(a),normalizarNombre(b)]));
export function prepararAcomodoOficial(fuente,pases) {
  const fallar = mensaje => {throw Object.assign(new Error(mensaje),{status:409});};
  if(!Array.isArray(fuente)||fuente.length!==22) fallar('Se requieren las 22 mesas del Excel definitivo.');
  const usados=new Set(), configuracion=[], cambios=[], nuevos=[];
  for(const mesa of fuente) {
    if(!Number.isInteger(mesa.numero)||mesa.numero<1||mesa.numero>22||configuracion.some(m=>m.numero===mesa.numero)||!Number.isInteger(mesa.capacidad)||mesa.capacidad<1||mesa.capacidad>30||typeof mesa.nombre!=='string'||!Array.isArray(mesa.personas)) fallar('Configuración de mesas inválida.');
    const padres=[];let ocupados=0;
    for(const persona of mesa.personas) {
      if(typeof persona.nombre!=='string'||!Number.isInteger(persona.lugares)||persona.lugares<1||persona.lugares>16) fallar('Persona o cantidad inválida.');
      ocupados+=persona.lugares;
      const nombre=normalizarNombre(persona.nombre), clave=aliases.get(nombre)||nombre;
      const matches=pases.filter(p=>normalizarNombre(p.nombre)===clave&&!usados.has(p.id));
      const padre=PADRES.find(p=>normalizarNombre(p.nombre)===clave);
      if(padre&&!matches.length&&persona.lugares===1) {padres.push(padre.nombre);continue;}
      if(!matches.length&&clave==='lolita'&&persona.lugares===1) {nuevos.push({nombre:persona.nombre,mesa:mesa.numero});continue;}
      if(matches.length!==persona.lugares) fallar(`Revisar ${persona.nombre}: Excel ${persona.lugares}, registros ${matches.length}.`);
      if(matches.length>1&&new Set(matches.map(p=>p.confirmacion_id)).size>1) fallar(`Hay grupos diferentes con el nombre ${persona.nombre}.`);
      for(const p of matches){usados.add(p.id);cambios.push({id:p.id,mesa:mesa.numero});}
    }
    if(ocupados>mesa.capacidad) fallar(`La mesa ${mesa.nombre} excede su cupo.`);
    configuracion.push({numero:mesa.numero,nombre:mesa.nombre,capacidad:mesa.capacidad,tipo:mesa.nombre.startsWith('Imperial')?'Imperial':'Estándar',grupoPlano:mesa.grupo,ubicacion:mesa.ubicacion,padres,categoria:mesa.grupo});
  }
  for(const p of pases)if(!usados.has(p.id))cambios.push({id:p.id,mesa:null});
  configuracion.sort((a,b)=>a.numero-b.numero);cambios.sort((a,b)=>a.id.localeCompare(b.id));
  const huella=createHash('sha256').update(JSON.stringify([fuente,pases.map(p=>[p.id,p.nombre,p.mesa,p.mesa_manual]).sort(),cambios])).digest('hex');
  return {configuracion,cambios,nuevos,huella,pendientes:pases.filter(p=>!usados.has(p.id)).map(p=>p.nombre)};
}
