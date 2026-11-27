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
 // Segunda conexión: Meta usa el mismo directorio y sus propias firmas, estados e idempotencia.
 Object.assign(process.env,{META_WHATSAPP_TOKEN:'token-meta-prueba',META_APP_SECRET:'secret-meta-prueba',META_VERIFY_TOKEN:'verify-meta-prueba',META_PHONE_NUMBER_ID:'123456789',META_WABA_ID:'987654321',META_TEMPLATE_NAME:'pase_boda'});
 await sql`DELETE FROM bot_whatsapp_bajas`;
 await call({accion:'configurar',numero:'8188888888',novia:'8111111111',proveedor:'meta'});
 const meta=await handler('whatsapp-meta.js');
 const get=respuesta();await meta({method:'GET',url:'/api/whatsapp-meta?hub.mode=subscribe&hub.verify_token=verify-meta-prueba&hub.challenge=123'},get);assert.equal(get.data,'123');
 const textos=[];let llamadasMeta=0,estadoPlantilla='PENDING';
 globalThis.fetch=async(url,options)=>{assert(url.startsWith('https://graph.facebook.com/'));if(url.includes('/message_templates?'))return {ok:true,json:async()=>({data:[{name:'pase_boda',language:'es_MX',status:estadoPlantilla}]})};llamadasMeta++;textos.push(JSON.parse(options.body));return {ok:true,json:async()=>({messages:[{id:'wamid.salida'+llamadasMeta}]})};};
 previa=(await call({accion:'previsualizar',ids:[id]})).data;
 assert.equal((await call({accion:'estado'})).data.conexion.listo,false);
 assert.equal((await call({accion:'enviar',ids:[id],huella:previa.huella,consentimiento:true})).code,409);assert.equal(llamadasMeta,0);
 estadoPlantilla='APPROVED';
 await call({accion:'enviar',ids:[id],huella:previa.huella,consentimiento:true});await call({accion:'enviar',ids:[id],huella:previa.huella,consentimiento:true});assert.equal(llamadasMeta,1);
 const payload=mensaje=>({object:'whatsapp_business_account',entry:[{id:'987654321',changes:[{field:'messages',value:{metadata:{phone_number_id:'123456789'},messages:[mensaje]}}]}]});
 async function eventoMeta(data,firmado=true){const raw=JSON.stringify(data),req=Readable.from([raw]);req.method='POST';req.headers={'content-type':'application/json','x-hub-signature-256':firmado?'sha256='+createHmac('sha256',process.env.META_APP_SECRET).update(raw).digest('hex'):'firma-falsa'};const r=respuesta();await meta(req,r);return r;}
 const mensaje={id:'wamid.entrada1',from:'528122222222',type:'text',text:{body:'MI PASE'}};
 assert.equal((await eventoMeta(payload(mensaje),false)).code,403);assert.equal(llamadasMeta,1);
 await eventoMeta(payload(mensaje));await eventoMeta(payload(mensaje));assert.equal(llamadasMeta,2);assert(textos.at(-1).text.body.includes('pase-grupo#'));
 const extranjero=payload({...mensaje,id:'wamid.extranjero'});extranjero.entry[0].changes[0].value.metadata.phone_number_id='000000000';await eventoMeta(extranjero);assert.equal(llamadasMeta,2);
 await eventoMeta(payload({...mensaje,id:'wamid.privado',text:{body:'CONFIRMADOS'}}));assert(!textos.at(-1).text.body.includes('Avances'));
 await eventoMeta(payload({...mensaje,id:'wamid.novia',from:'528111111111',text:{body:'CONFIRMADOS'}}));assert(textos.at(-1).text.body.includes('Confirmados: 2'));
 await eventoMeta(payload({...mensaje,id:'wamid.novia-mx',from:'5218111111111',text:{body:'CONFIRMADOS'}}));assert(textos.at(-1).text.body.includes('Confirmados: 2'));assert.equal(textos.at(-1).to,'5218111111111');
 const entregado=payload(mensaje);const valor=entregado.entry[0].changes[0].value;delete valor.messages;valor.statuses=[{id:'wamid.salida1',status:'delivered'}];await eventoMeta(entregado);valor.statuses[0].status='sent';await eventoMeta(entregado);
 assert.equal((await sql`SELECT estado FROM bot_whatsapp_envios WHERE sid='wamid.salida1'`)[0].estado,'entregado');
 const nuevo={...datos,id:randomUUID(),nombres:['Nuevo grupo automático'],telefono:'528133333333'};
 await guardarConfirmacion(sql,nuevo);await generarPases(sql,nuevo);await actualizarMesas(sql);
 await sql`INSERT INTO directorio_envios_boda(fuente_id,datos) VALUES('auto',${JSON.stringify({fuenteId:'auto',nombre:nuevo.nombres[0],titular:true,telefono:nuevo.telefono,fila:2})}::jsonb)`;
 const programacion=(await call({accion:'previsualizar',ids:[nuevo.id]})).data;
 assert.equal((await call({accion:'armar_automatico',ids:[nuevo.id],huella:programacion.huella,consentimiento:true})).code,409);
 process.env.CRON_SECRET='secreto-scheduler-prueba';
 assert.equal((await call({accion:'armar_automatico',ids:[nuevo.id],huella:'invalida',consentimiento:true})).code,409);
 const armado=await call({accion:'armar_automatico',ids:[nuevo.id],huella:programacion.huella,consentimiento:true});
 assert.equal(armado.code,200,JSON.stringify(armado.data));assert.equal(armado.data.automatico.total,1);
 assert.equal((await call({accion:'armar_automatico',ids:[nuevo.id],huella:programacion.huella,consentimiento:true})).code,409);
 assert.equal((await call({accion:'cancelar_automatico'})).data.automatico.estado,'desactivado');
 console.log('Meta integrada: plantilla, desafío GET, firma JSON, aislamiento por cuenta y número, respuesta única, reportes privados y estados: OK.');
 console.log('Bot integrado: envío único, consentimiento, firmas, recuperación propia, reportes privados, estados ordenados y bajas: OK. Ningún WhatsApp real enviado.');
}finally{await db.close();}
