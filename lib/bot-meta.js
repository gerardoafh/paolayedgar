import { createHmac,timingSafeEqual } from 'node:crypto';
import { configuracionBot } from './bot-boda.js';

export const webhookMeta='https://paola-edgar.vercel.app/api/whatsapp-meta';
export async function consultarPlantillaMeta(env=process.env,fetcher=fetch) {
  if(!configuracionBot({...env,WHATSAPP_PROVEEDOR:'meta'}).listo)return {aprobada:false,estado:'SIN_CONFIGURAR'};
  const query=new URLSearchParams({name:env.META_TEMPLATE_NAME,fields:'name,status,language'});
  try {
    const response=await fetcher(`https://graph.facebook.com/${env.META_API_VERSION||'v27.0'}/${env.META_WABA_ID}/message_templates?${query}`,{
      headers:{Authorization:'Bearer '+env.META_WHATSAPP_TOKEN},signal:AbortSignal.timeout(8000)
    });
    const data=await response.json();
    if(!response.ok)return {aprobada:false,estado:'NO_VERIFICADA'};
    const plantilla=data.data?.find(p=>p.name===env.META_TEMPLATE_NAME&&p.language===(env.META_TEMPLATE_LANGUAGE||'es_MX'));
    return {aprobada:plantilla?.status==='APPROVED',estado:plantilla?.status||'NO_ENCONTRADA'};
  }catch{return {aprobada:false,estado:'NO_VERIFICADA'};}
}
export function validarFirmaMeta(raw,secret,firma) {
  if(!secret||typeof firma!=='string'||!/^sha256=[a-f0-9]{64}$/.test(firma))return false;
  const a=createHmac('sha256',secret).update(raw).digest(),b=Buffer.from(firma.slice(7),'hex');
  return a.length===b.length&&timingSafeEqual(a,b);
}
export function verificarMeta(query,token) {
  if(!token||query.get('hub.mode')!=='subscribe')return null;
  const a=Buffer.from(token),b=Buffer.from(query.get('hub.verify_token')||'');
  const challenge=query.get('hub.challenge');
  return a.length===b.length&&timingSafeEqual(a,b)&&/^\d{1,100}$/.test(challenge||'')?challenge:null;
}
export async function enviarMensajeMeta(to,mensaje,env=process.env,fetcher=fetch) {
  if(!env.META_WHATSAPP_TOKEN||!/^\d{5,30}$/.test(env.META_PHONE_NUMBER_ID||'')||!/^v\d{1,2}\.0$/.test(env.META_API_VERSION||'v27.0'))throw new Error('META_NO_CONFIGURADO');
  const response=await fetcher(`https://graph.facebook.com/${env.META_API_VERSION||'v27.0'}/${env.META_PHONE_NUMBER_ID}/messages`,{
    method:'POST',headers:{Authorization:'Bearer '+env.META_WHATSAPP_TOKEN,'Content-Type':'application/json'},
    body:JSON.stringify({messaging_product:'whatsapp',recipient_type:'individual',to,...mensaje}),signal:AbortSignal.timeout(8000)
  });
  const data=await response.json();
  if(!response.ok)throw Object.assign(new Error('META_'+(Number(data.error?.code)||response.status)),{rechazado:true});
  const id=data.messages?.[0]?.id;
  if(typeof id!=='string'||!id.startsWith('wamid.')||id.length>512)throw new Error('RESPUESTA_META_INCIERTA');
  return id;
}
export async function enviarPaseMeta(grupo,env=process.env,fetcher=fetch) {
  if(!configuracionBot({...env,WHATSAPP_PROVEEDOR:'meta'}).listo)throw new Error('BOT_NO_CONFIGURADO');
  return enviarMensajeMeta(grupo.telefono,{type:'template',template:{
    name:env.META_TEMPLATE_NAME,language:{code:env.META_TEMPLATE_LANGUAGE||'es_MX'},
    components:[{type:'body',parameters:[grupo.principal,String(grupo.cantidad),grupo.mesas,grupo.url].map(text=>({type:'text',text}))}]
  }},env,fetcher);
}
export async function guardarEstadoMeta(sql,status) {
  const orden={sent:3,failed:4,delivered:5,read:6},estados={sent:'enviado',failed:'error',delivered:'entregado',read:'leido'};
  if(!orden[status.status]||typeof status.id!=='string'||!status.id.startsWith('wamid.')||status.id.length>512)return;
  const error=status.errors?.[0]?.code;
  await sql`WITH recibido AS (
    INSERT INTO bot_whatsapp_estados(sid,estado,orden,error) VALUES(${status.id},${estados[status.status]},${orden[status.status]},${error?String(error):null})
    ON CONFLICT(sid) DO UPDATE SET estado=EXCLUDED.estado,orden=EXCLUDED.orden,error=EXCLUDED.error
    WHERE bot_whatsapp_estados.orden<=EXCLUDED.orden RETURNING sid,estado,error
  ) UPDATE bot_whatsapp_envios e SET estado=r.estado,error=r.error,actualizado=NOW() FROM recibido r WHERE e.sid=r.sid`;
}
