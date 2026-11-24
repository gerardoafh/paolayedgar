import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { crearColaEnvios, leerDirectorioExcel, normalizarTelefono } from '../lib/envios.js';

test('importa titulares y teléfonos del Excel sin convertirlos en confirmaciones',async()=>{
  const libro=new ExcelJS.Workbook(),s=libro.addWorksheet('Invitados');
  s.getCell('B1').value='Nombre completo';
  s.getCell('A2').value=1;s.getCell('B2').value='Ana';s.getCell('C2').value='Ramírez';
  s.getCell('H2').value='Sí';s.getCell('J2').value='81 1234 5678';
  const filas=await leerDirectorioExcel(await libro.xlsx.writeBuffer());
  assert.equal(filas[0].nombre,'Ana Ramírez');
  assert.equal(filas[0].telefono,'528112345678');assert(filas[0].titular);
  assert(!('confirmado' in filas[0]));assert(!('mesa' in filas[0]));
  assert.equal(normalizarTelefono('12345'),null);
  s.getCell('A2').value=null;
  const sinId=await leerDirectorioExcel(await libro.xlsx.writeBuffer());
  assert.match(sinId[0].fuenteId,/^sin-id-/);
  assert.equal(sinId[0].nombre,'Ana Ramírez');
});

test('solo prepara mensajes para líderes con coincidencia única, teléfono y mesa',()=>{
  const dir=[
    {fuenteId:'1',nombre:'Ana Ramirez',titular:true,telefono:'528112345678'},
    {fuenteId:'2',nombre:'Nombre duplicado',titular:true,telefono:'528112345678'},
    {fuenteId:'3',nombre:'Nombre duplicado',titular:true,telefono:'528112345678'},
    {fuenteId:'4',nombre:'Pendiente',titular:true,telefono:'528112345678'}
  ];
  const pases=[
    {id:'a',confirmacion_id:'g1',nombre:'Ana Ramírez',token:'a'.repeat(64),mesa:3},
    {id:'b',confirmacion_id:'g1',nombre:'Hijo de Ana',token:'b'.repeat(64),mesa:3},
    {id:'c',confirmacion_id:'g2',nombre:'Nombre duplicado',token:'c'.repeat(64),mesa:4},
    {id:'d',confirmacion_id:'g3',nombre:'Pendiente',token:'d'.repeat(64),mesa:null}
  ];
  const {cola,resumen}=crearColaEnvios(dir,pases);
  assert.equal(resumen.listos,1);assert.equal(cola[0].cantidad,2);
  assert(cola[0].whatsapp.startsWith('https://wa.me/528112345678?'));
  assert.equal(cola[1].telefono,null);assert.equal(cola[2].whatsapp,null);
  const manual=crearColaEnvios(dir,pases,[{confirmacion_id:'g2',fuente_id:'2'}]);
  assert.equal(manual.resumen.listos,2);
  assert.equal(pases[0].mesa,3);
});
