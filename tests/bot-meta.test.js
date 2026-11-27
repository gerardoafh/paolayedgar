import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { configuracionBot,contenidoBot } from '../lib/bot-boda.js';
import { numeroWhatsApp,esAdminBot } from '../lib/bot-boda.js';
import { validarFirmaMeta,verificarMeta,enviarPaseMeta,consultarPlantillaMeta } from '../lib/bot-meta.js';
const env={WHATSAPP_PROVEEDOR:'meta',WHATSAPP_BOT_NUMERO:'8188888888',WHATSAPP_ADMIN_NUMEROS:'8111111111',META_WHATSAPP_TOKEN:'token-prueba',META_APP_SECRET:'secret-prueba',META_VERIFY_TOKEN:'verificacion-prueba',META_PHONE_NUMBER_ID:'123456789',META_WABA_ID:'987654321',META_TEMPLATE_NAME:'pase_boda',META_TEMPLATE_LANGUAGE:'es_MX'};
test('solo permite lotes con la plantilla aprobada en el idioma configurado',async()=>{
  for(const status of ['PENDING','REJECTED','PAUSED','APPROVED']) {
    const result=await consultarPlantillaMeta(env,async()=>({ok:true,json:async()=>({data:[{name:'pase_boda',language:'es_MX',status}]})}));
    assert.equal(result.aprobada,status==='APPROVED');assert.equal(result.estado,status);
  }
  assert.equal((await consultarPlantillaMeta(env,async()=>({ok:true,json:async()=>({data:[{name:'pase_boda',language:'en_US',status:'APPROVED'}]})})) ).aprobada,false);
  assert.equal((await consultarPlantillaMeta(env,async()=>{throw Error('sin conexion');})).aprobada,false);
});
test('reconoce el remitente mexicano con 521 como el mismo teléfono autorizado con 52',()=>{
  assert.equal(numeroWhatsApp('5218111111111'),'528111111111');
  assert(esAdminBot(numeroWhatsApp('5218111111111'),env));
  assert(!esAdminBot(numeroWhatsApp('5218111111112'),env));
});
test('Meta verifica el cuerpo original y rechaza firmas alteradas y tokens de suscripción incorrectos',()=>{
  const raw=Buffer.from('{"object":"whatsapp_business_account"}');
  const firma='sha256='+createHmac('sha256',env.META_APP_SECRET).update(raw).digest('hex');
  assert(validarFirmaMeta(raw,env.META_APP_SECRET,firma));
  assert(!validarFirmaMeta(Buffer.concat([raw,Buffer.from(' ')]),env.META_APP_SECRET,firma));
  assert(!validarFirmaMeta(raw,'otro',firma));assert(!validarFirmaMeta(raw,env.META_APP_SECRET,'firma-invalida'));
  const query=new URLSearchParams({'hub.mode':'subscribe','hub.verify_token':env.META_VERIFY_TOKEN,'hub.challenge':'12345'});
  assert.equal(verificarMeta(query,env.META_VERIFY_TOKEN),'12345');assert.equal(verificarMeta(query,'otro'),null);assert.equal(verificarMeta(query,''),null);
});
test('Meta usa su plantilla con las cuatro variables y no depende de credenciales de Twilio',async()=>{
  assert(configuracionBot(env).listo);assert(!configuracionBot({...env,META_APP_SECRET:''}).listo);
  assert.notEqual(contenidoBot(env),contenidoBot({...env,META_TEMPLATE_LANGUAGE:'es'}));
  const grupo={principal:'Ana',cantidad:2,mesas:'Mesa 01',telefono:'528122222222',url:'https://paola-edgar.vercel.app/pase-grupo#'+'a'.repeat(64)};
  const id=await enviarPaseMeta(grupo,env,async(url,options)=>{
    assert.equal(url,'https://graph.facebook.com/v27.0/123456789/messages');assert.equal(options.headers.Authorization,'Bearer token-prueba');
    const body=JSON.parse(options.body);assert.equal(body.to,grupo.telefono);assert.equal(body.type,'template');assert.equal(body.template.language.code,'es_MX');assert.deepEqual(body.template.components[0].parameters.map(p=>p.text),['Ana','2','Mesa 01',grupo.url]);
    return {ok:true,json:async()=>({messages:[{id:'wamid.prueba'}]})};
  });assert.equal(id,'wamid.prueba');
  await assert.rejects(()=>enviarPaseMeta(grupo,{...env,META_PHONE_NUMBER_ID:'invalido'},()=>{throw Error('No debe enviar');}),/BOT_NO_CONFIGURADO/);
});
