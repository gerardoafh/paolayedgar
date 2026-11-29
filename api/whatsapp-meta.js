import { neon } from '@neondatabase/serverless';
import { waitUntil } from '@vercel/functions';
import { leerEnvios } from '../lib/envios.js';
import { entornoBot,prepararBot,responderBot,numeroWhatsApp } from '../lib/bot-boda.js';
import { validarFirmaMeta,verificarMeta,enviarMensajeMeta,guardarEstadoMeta } from '../lib/bot-meta.js';
import { responderComandoFotos } from '../lib/fotos-boda.js';

export const config={api:{bodyParser:false},maxDuration:300};

async function ejecutarComandoFotos(sql, message, comando, env) {
  let respuesta;
  try {
    respuesta = await responderComandoFotos(sql, comando, env);
  } catch {
    respuesta = 'El envío de fotos requiere revisión. Puedes repetir el comando para continuar con los pendientes.';
  }
  try {
    await enviarMensajeMeta(message.from, { type: 'text', text: { body: respuesta, preview_url: false } }, env);
    await sql`UPDATE bot_whatsapp_recibidos SET respuesta=${respuesta},estado='completado' WHERE sid=${message.id}`;
  } catch (error) {
    await sql`UPDATE bot_whatsapp_recibidos SET respuesta=${respuesta},estado=${error.rechazado?'error':'verificar'} WHERE sid=${message.id}`;
  }
}
export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method==='GET') {
    const challenge=verificarMeta(new URL(req.url,'https://paola-edgar.vercel.app').searchParams,process.env.META_VERIFY_TOKEN);
    if(challenge===null)return res.status(403).end();
    res.setHeader('Content-Type','text/plain');return res.status(200).send(challenge);
  }
  if(req.method!=='POST')return res.status(405).end();
  if(!process.env.META_APP_SECRET)return res.status(503).end();
  try {
    if(!String(req.headers['content-type']||'').startsWith('application/json'))return res.status(400).end();
    const partes=[];let size=0;for await(const parte of req){const b=Buffer.from(parte);size+=b.length;if(size>1048576)return res.status(413).end();partes.push(b);}
    const raw=Buffer.concat(partes);
    if(!validarFirmaMeta(raw,process.env.META_APP_SECRET,req.headers['x-hub-signature-256']))return res.status(403).end();
    let data;try{data=JSON.parse(raw.toString('utf8'));}catch{return res.status(400).end();}
    if(data.object!=='whatsapp_business_account'||!Array.isArray(data.entry))return res.status(400).end();
    const sql=neon(process.env.DATABASE_URL||process.env.POSTGRES_URL);await prepararBot(sql);const env=await entornoBot(sql);
    if(env.WHATSAPP_PROVEEDOR!=='meta'||!env.META_PHONE_NUMBER_ID||!env.META_WABA_ID||!env.META_WHATSAPP_TOKEN)return res.status(503).end();
    const inicio=Date.now();let cola;
    for(const entry of data.entry)for(const change of entry.changes||[]) {
      const value=change.value;
      if(String(entry.id)!==env.META_WABA_ID||change.field!=='messages'||String(value?.metadata?.phone_number_id)!==env.META_PHONE_NUMBER_ID)continue;
      for(const status of value.statuses||[])await guardarEstadoMeta(sql,status);
      for(const message of value.messages||[]) {
        if(Date.now()-inicio>45000)return res.status(503).end();
        // No se autoriza por nombre de perfil o por BSUID: solo teléfono verificable del remitente.
        const numero=numeroWhatsApp(message.from);
        if(!numero||!/^\d{10,15}$/.test(message.from)||message.type!=='text'||typeof message.text?.body!=='string'||typeof message.id!=='string'||!message.id.startsWith('wamid.')||message.id.length>512)continue;
        const comando = message.text.body.trim().replace(/\s+/g, ' ').toUpperCase();
        if (numero === numeroWhatsApp(env.WHATSAPP_FOTOS_ADMIN) &&
            (comando === 'ESTADO FOTOS' || comando === 'ENVIAR FOTOS')) {
          const claimed = await sql`INSERT INTO bot_whatsapp_recibidos(sid,respuesta,estado)
            VALUES(${message.id},'', 'procesando') ON CONFLICT(sid) DO NOTHING RETURNING sid`;
          if (claimed.length) waitUntil(ejecutarComandoFotos(sql, message, comando, env));
          continue;
        }
        cola ||= (await leerEnvios(sql)).cola;
        const respuesta=await responderBot(sql,message.text.body.slice(0,500),numero,cola,env);
        const claimed=await sql`INSERT INTO bot_whatsapp_recibidos(sid,respuesta,estado) VALUES(${message.id},${respuesta},'procesando') ON CONFLICT(sid) DO NOTHING RETURNING sid`;
        if(!claimed.length)continue;
        try {
          // Responde al identificador telefónico exacto de Meta; la autorización usa la forma normalizada.
          await enviarMensajeMeta(message.from,{type:'text',text:{body:respuesta.slice(0,4000),preview_url:false}},env);
          await sql`UPDATE bot_whatsapp_recibidos SET estado='completado' WHERE sid=${message.id}`;
        }catch(error){
          // Si la aceptación es incierta, un reintento del webhook no duplica la respuesta.
          await sql`UPDATE bot_whatsapp_recibidos SET estado=${error.rechazado?'error':'verificar'} WHERE sid=${message.id}`;
        }
      }
    }
    return res.status(200).end();
  }catch{console.error('Error al procesar webhook Meta.');return res.status(503).end();}
}
