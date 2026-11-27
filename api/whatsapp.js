import { neon } from '@neondatabase/serverless';
import { leerEnvios } from '../lib/envios.js';
import { entornoBot,webhookBoda,validarFirmaTwilio,numeroWhatsApp,configuracionBot,prepararBot,responderBot,xmlMensaje } from '../lib/bot-boda.js';

export const config={api:{bodyParser:false},maxDuration:60};
export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).end();
  if(!process.env.TWILIO_AUTH_TOKEN)return res.status(503).end();
  try {
    if(!String(req.headers['content-type']||'').startsWith('application/x-www-form-urlencoded'))return res.status(400).end();
    const partes=[];let size=0;for await(const parte of req){const b=Buffer.from(parte);size+=b.length;if(size>65536)return res.status(413).end();partes.push(b);}
    const form=new URLSearchParams(Buffer.concat(partes).toString('utf8')),params={};
    for(const [key,value] of form){if(Object.hasOwn(params,key))return res.status(400).end();params[key]=value;}
    if(!validarFirmaTwilio(webhookBoda,params,process.env.TWILIO_AUTH_TOKEN,req.headers['x-twilio-signature'])||params.AccountSid!==process.env.TWILIO_ACCOUNT_SID)return res.status(403).end();
    const sql=neon(process.env.DATABASE_URL||process.env.POSTGRES_URL);await prepararBot(sql);const env=await entornoBot(sql);
    if(env.WHATSAPP_PROVEEDOR!=='twilio')return res.status(503).end();
    if(params.MessageStatus) {
      const orden={accepted:1,queued:1,sending:2,sent:3,failed:4,undelivered:4,delivered:5,read:6};
      if(!orden[params.MessageStatus]||!/^SM[a-f0-9]{32}$/i.test(params.MessageSid||''))return res.status(400).end();
      const estado={accepted:'aceptado',queued:'aceptado',sending:'enviando',sent:'enviado',failed:'error',undelivered:'no_entregado',delivered:'entregado',read:'leido'}[params.MessageStatus];
      await sql`WITH recibido AS (
        INSERT INTO bot_whatsapp_estados(sid,estado,orden,error) VALUES(${params.MessageSid},${estado},${orden[params.MessageStatus]},${params.ErrorCode||null})
        ON CONFLICT(sid) DO UPDATE SET estado=EXCLUDED.estado,orden=EXCLUDED.orden,error=EXCLUDED.error
        WHERE bot_whatsapp_estados.orden<=EXCLUDED.orden RETURNING sid,estado,error
      ) UPDATE bot_whatsapp_envios e SET estado=r.estado,error=r.error,actualizado=NOW() FROM recibido r WHERE e.sid=r.sid`;
      return res.status(204).end();
    }
    const numero=numeroWhatsApp(params.From);
    if(!numero||numeroWhatsApp(params.To)!==configuracionBot(env).numero||!/^SM[a-f0-9]{32}$/i.test(params.MessageSid||''))return res.status(400).end();
    const previas=await sql`SELECT respuesta FROM bot_whatsapp_recibidos WHERE sid=${params.MessageSid}`;
    let respuesta=previas[0]?.respuesta;
    if(respuesta===undefined) {
      const {cola}=await leerEnvios(sql);respuesta=await responderBot(sql,String(params.Body||'').slice(0,500),numero,cola,env);
      const rows=await sql`INSERT INTO bot_whatsapp_recibidos(sid,respuesta) VALUES(${params.MessageSid},${respuesta}) ON CONFLICT(sid) DO UPDATE SET sid=EXCLUDED.sid RETURNING respuesta`;
      respuesta=rows[0].respuesta;
    }
    res.setHeader('Content-Type','application/xml; charset=utf-8');return res.status(200).send(xmlMensaje(respuesta));
  }catch{console.error('Error al procesar WhatsApp.');return res.status(503).end();}
}
