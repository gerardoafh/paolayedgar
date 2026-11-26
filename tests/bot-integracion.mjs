// Opcional: requiere @electric-sql/pglite. Transporte de WhatsApp simulado.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Readable } from 'node:stream';
import { randomUUID,createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import { guardarConfirmacion } from '../lib/confirmaciones.js';
import { generarPases } from '../lib/pases.js';
import { actualizarMesas } from '../lib/mesas.js';
import { prepararDirectorio } from '../lib/envios.js';
import { webhookBoda } from '../lib/bot-boda.js';
const db=new PGlite();
const sql=(s,...v)=>{const text=s.reduce((a,p,i)=>a+p+(i<v.length?'$'+(i+1):''),'');return {text,values:v,then(ok,no){return db.query(text,v).then(r=>r.rows).then(ok,no);}};};
sql.transaction=queries=>db.transaction(async tx=>{const out=[];for(const q of queries)out.push((await tx.query(q.text,q.values)).rows);return out;});
globalThis.sqlBotPrueba=sql;
Object.assign(process.env,{RECEPCION_CLAVE:'clave-de-prueba',TWILIO_ACCOUNT_SID:'AC'+'a'.repeat(32),TWILIO_AUTH_TOKEN:'token-prueba',TWILIO_CONTENT_SID:'HX'+'b'.repeat(32)});
async function handler(nombre){let codigo=readFileSync(resolve('api',nombre),'utf8').replace("import { neon } from '@neondatabase/serverless';","const neon=()=>globalThis.sqlBotPrueba;");codigo=codigo.replace(/from '(\.\.\/lib\/[^']+)'/g,(_,p)=>'from '+JSON.stringify(pathToFileURL(resolve('api',p)).href));return (await import('data:text/javascript;base64,'+Buffer.from(codigo).toString('base64'))).default;}
function respuesta(){return {code:200,data:null,setHeader(){},status(n){this.code=n;return this;},json(d){this.data=d;return this;},send(d){this.data=d;return this;},end(){return this;}};}
try{
 const id=randomUUID(),datos={id,nombres:['Invitado de prueba','Acompañante real'],relacion:'Amigos de la novia',telefono:'528135910620',integrantes:[]};
 await guardarConfirmacion(sql,datos);await generarPases(sql,datos);await actualizarMesas(sql);await prepararDirectorio(sql);
 await sql`INSERT INTO directorio_envios_boda(fuente_id,datos) VALUES('test',${JSON.stringify({fuenteId:'test',nombre:datos.nombres[0],titular:true,telefono:'528122222222',fila:1})}::jsonb)`;
 const bot=await handler('bot.js'),whatsapp=await handler('whatsapp.js');
 async function call(body){const r=respuesta();await bot({method:'POST',headers:{authorization:'Bearer clave-de-prueba'},body},r);return r;}
 assert.equal((await call({accion:'configurar',numero:'8188888888',novia:'8111111111'})).code,200);
 let previa=(await call({accion:'previsualizar',ids:[id]})).data;
 let envios=0;globalThis.fetch=async()=>{envios++;return {ok:true,json:async()=>({sid:'SM'+'c'.repeat(32)})};};
 assert.equal((await call({accion:'enviar',ids:[id],huella:previa.huella,consentimiento:false})).code,409);
 assert.equal(envios,0);
 await call({accion:'enviar',ids:[id],huella:previa.huella,consentimiento:true});
 await call({accion:'enviar',ids:[id],huella:previa.huella,consentimiento:true});assert.equal(envios,1);
 async function webhook(params,firmado=true){const req=Readable.from([new URLSearchParams(params).toString()]);req.method='POST';req.headers={'content-type':'application/x-www-form-urlencoded','x-twilio-signature':firmado?createHmac('sha1',process.env.TWILIO_AUTH_TOKEN).update(webhookBoda+Object.keys(params).sort().map(k=>k+params[k]).join('')).digest('base64'):'firma-falsa'};const r=respuesta();await whatsapp(req,r);return r;}
 const inbound={AccountSid:process.env.TWILIO_ACCOUNT_SID,MessageSid:'SM'+'d'.repeat(32),From:'whatsapp:+528122222222',To:'whatsapp:+528188888888',Body:'MI PASE'};
 assert.equal((await webhook(inbound,false)).code,403);
 const invitado=await webhook(inbound);assert.equal(invitado.code,200);assert(invitado.data.includes('pase-grupo#'));
 const privado=await webhook({...inbound,MessageSid:'SM'+'e'.repeat(32),Body:'CONFIRMADOS'});assert(!privado.data.includes('Avances'));
 const novia=await webhook({...inbound,From:'whatsapp:+528111111111',MessageSid:'SM'+'f'.repeat(32),Body:'CONFIRMADOS'});assert(novia.data.includes('Confirmados: 2'));
 const status={AccountSid:process.env.TWILIO_ACCOUNT_SID,MessageSid:'SM'+'c'.repeat(32),MessageStatus:'delivered'};
 assert.equal((await webhook(status)).code,204);await webhook({...status,MessageStatus:'sent'});
 assert.equal((await sql`SELECT estado FROM bot_whatsapp_envios`)[0].estado,'entregado');
 await webhook({...inbound,MessageSid:'SM'+'1'.repeat(32),Body:'BAJA'});
 assert.equal((await call({accion:'previsualizar',ids:[id]})).code,409);
 console.log('Bot integrado: envío único, consentimiento, firmas, recuperación propia, reportes privados, estados ordenados y bajas: OK. Ningún WhatsApp real enviado.');
}finally{await db.close();}
