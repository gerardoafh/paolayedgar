import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { validarFirmaTwilio,configuracionBot,xmlMensaje,responderBot,enviarPaseTwilio,claveEnvio,huellaLote } from '../lib/bot-boda.js';
const env={TWILIO_ACCOUNT_SID:'AC'+'a'.repeat(32),TWILIO_AUTH_TOKEN:'secreto-prueba',WHATSAPP_BOT_NUMERO:'8188888888',WHATSAPP_ADMIN_NUMEROS:'8111111111',TWILIO_CONTENT_SID:'HX'+'b'.repeat(32)};
const grupo={id:'g1',principal:'Ana',cantidad:2,mesas:'Mesa 01',telefono:'528122222222',url:'https://paola-edgar.vercel.app/pase-grupo#'+'a'.repeat(64),listo:true};
test('valida firmas con URL y todos los parámetros; rechaza cuerpos alterados',()=>{
  const url='https://example.com/api/whatsapp',params={Body:'Mi pase',From:'whatsapp:+528122222222'};
  const firma=createHmac('sha1',env.TWILIO_AUTH_TOKEN).update(url+'BodyMi paseFromwhatsapp:+528122222222').digest('base64');
  assert(validarFirmaTwilio(url,params,env.TWILIO_AUTH_TOKEN,firma));
  assert(!validarFirmaTwilio(url,{...params,Body:'Resumen'},env.TWILIO_AUTH_TOKEN,firma));
  assert(!validarFirmaTwilio(url+'?otro=1',params,env.TWILIO_AUTH_TOKEN,firma));
  assert(!validarFirmaTwilio(url,params,'',firma));
  assert.equal(xmlMensaje('<Ana & familia>'),'<?xml version="1.0" encoding="UTF-8"?><Response><Message>&lt;Ana &amp; familia&gt;</Message></Response>');
});
test('el invitado solo recupera los pases del teléfono registrado y no accede a reportes',async()=>{
  let llamadas=0;const sql=async()=>{llamadas++;throw Error('No debe consultar datos privados');};
  const respuesta=await responderBot(sql,'Envíame mi pase',grupo.telefono,[grupo,{...grupo,telefono:'528133333333',url:'pase-privado-de-otro'}],env);
  assert(respuesta.includes(grupo.url));assert(!respuesta.includes('pase-privado-de-otro'));
  assert(!(await responderBot(sql,'confirmados',grupo.telefono,[grupo],env)).includes('Avances'));
  assert((await responderBot(sql,'mi pase','528144444444',[grupo],env)).includes('no tiene un pase vinculado'));assert.equal(llamadas,0);
});
test('solo el administrador obtiene avances actuales y las bajas se guardan',async()=>{
  const sql=async()=>[{confirmados:219,con_mesa:218,pendientes:1,llegadas:3}];
  const r=await responderBot(sql,'¿Cuántos confirmados hay?','528111111111',[grupo],env);
  assert(r.includes('Confirmados: 219'));assert(r.includes('Llegaron: 3'));
  let guardado=false;await responderBot(async()=>{guardado=true;return [];},'BAJA',grupo.telefono,[grupo],env);assert(guardado);
});

test('solo el administrador busca pases ajenos por titular o acompañante y no revela enlaces ambiguos',async()=>{
  const sql=async()=>{throw Error('La búsqueda no requiere consultar más datos');};
  const cola=[{...grupo,principal:'Ana Hernández',integrantes:['Ana Hernández','José Ramírez']},{...grupo,id:'g2',principal:'Ana López',integrantes:['Ana López'],url:'enlace-otro-grupo',telefono:'528133333333'}];
  const buscar=texto=>responderBot(sql,texto,'528111111111',cola,env);
  assert((await buscar('PASE Ana Hernández')).includes(grupo.url));
  assert((await buscar('pase de Jose Ramirez')).includes(grupo.url));
  const ambiguo=await buscar('PASE Ana');assert(ambiguo.includes('2 grupos'));assert(!ambiguo.includes(grupo.url));assert(!ambiguo.includes('enlace-otro-grupo'));
  assert((await buscar('PASE Persona Desconocida')).includes('No encontré'));
  const ajeno=await responderBot(sql,'PASE Ana López',grupo.telefono,cola,env);assert(!ajeno.includes('enlace-otro-grupo'));
});
test('usa plantilla, destinatario y variables exactas sin enviar nada cuando falta configuración',async()=>{
  assert(configuracionBot(env).listo);assert(!configuracionBot({}).listo);
  let llamadas=0;
  const sid=await enviarPaseTwilio(grupo,env,async(url,options)=>{llamadas++;assert(url.includes(env.TWILIO_ACCOUNT_SID));assert.equal(options.body.get('To'),'whatsapp:+'+grupo.telefono);assert.equal(options.body.get('ContentSid'),env.TWILIO_CONTENT_SID);assert.equal(options.body.get('Body'),null);assert.equal(JSON.parse(options.body.get('ContentVariables'))['4'],grupo.url);return {ok:true,json:async()=>({sid:'SM'+'c'.repeat(32)})};});
  assert.equal(sid,'SM'+'c'.repeat(32));assert.equal(llamadas,1);
  await assert.rejects(()=>enviarPaseTwilio(grupo,{},()=>{throw Error('No debe enviar');}),/BOT_NO_CONFIGURADO/);
  assert.notEqual(claveEnvio(grupo,'HX'),claveEnvio({...grupo,mesas:'Mesa 02'},'HX'));
  assert.equal(huellaLote([grupo,{...grupo,id:'g2'}],'HX'),huellaLote([{...grupo,id:'g2'},grupo],'HX'));
});
