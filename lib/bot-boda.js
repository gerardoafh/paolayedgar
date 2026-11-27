import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { normalizarTelefono } from './envios.js';
import { normalizarNombre } from './mesas.js';

export const webhookBoda = 'https://paola-edgar.vercel.app/api/whatsapp';
export const proveedorBot = env => env.WHATSAPP_PROVEEDOR || (env.TWILIO_ACCOUNT_SID?'twilio':'meta');
export const contenidoBot = env => proveedorBot(env)==='meta' ? ['meta',env.META_PHONE_NUMBER_ID||'',env.META_TEMPLATE_NAME||'',env.META_TEMPLATE_LANGUAGE||'es_MX'].join(':') : env.TWILIO_CONTENT_SID||'';
export function configuracionBot(env=process.env) {
  const proveedor=proveedorBot(env);
  const requeridas=proveedor==='meta'?['META_WHATSAPP_TOKEN','META_APP_SECRET','META_VERIFY_TOKEN','META_PHONE_NUMBER_ID','META_WABA_ID','META_TEMPLATE_NAME']:['TWILIO_ACCOUNT_SID','TWILIO_AUTH_TOKEN','TWILIO_CONTENT_SID'];
  const faltan=[...requeridas,'WHATSAPP_BOT_NUMERO','WHATSAPP_ADMIN_NUMEROS'].filter(k=>!env[k]);
  if(!['meta','twilio'].includes(proveedor))faltan.push('Proveedor válido');
  if(env.WHATSAPP_BOT_NUMERO&&!normalizarTelefono(env.WHATSAPP_BOT_NUMERO))faltan.push('WHATSAPP_BOT_NUMERO válido');
  const admins=(env.WHATSAPP_ADMIN_NUMEROS||'').split(',').map(normalizarTelefono).filter(Boolean);
  if(env.WHATSAPP_ADMIN_NUMEROS&&!admins.length)faltan.push('WHATSAPP_ADMIN_NUMEROS válido');
  if(proveedor==='twilio') {
    if(env.TWILIO_ACCOUNT_SID&&!/^AC[a-f0-9]{32}$/i.test(env.TWILIO_ACCOUNT_SID))faltan.push('TWILIO_ACCOUNT_SID válido');
    if(env.TWILIO_CONTENT_SID&&!/^HX[a-f0-9]{32}$/i.test(env.TWILIO_CONTENT_SID))faltan.push('TWILIO_CONTENT_SID válido');
  } else {
    for(const key of ['META_PHONE_NUMBER_ID','META_WABA_ID'])if(env[key]&&!/^\d{5,30}$/.test(env[key]))faltan.push(key+' válido');
    if(env.META_TEMPLATE_NAME&&!/^[a-z0-9_]{1,512}$/.test(env.META_TEMPLATE_NAME))faltan.push('META_TEMPLATE_NAME válido');
    if(!/^v\d{1,2}\.0$/.test(env.META_API_VERSION||'v27.0'))faltan.push('META_API_VERSION válido');
    if(!/^[a-z]{2}(?:_[A-Z]{2})?$/.test(env.META_TEMPLATE_LANGUAGE||'es_MX'))faltan.push('META_TEMPLATE_LANGUAGE válido');
  }
  return {listo:!faltan.length,proveedor,faltan,numero:normalizarTelefono(env.WHATSAPP_BOT_NUMERO),admins};
}
export function validarFirmaTwilio(url,params,token,firma) {
  if(!token||typeof firma!=='string')return false;
  const texto=url+Object.keys(params).sort().map(k=>k+params[k]).join('');
  const esperado=createHmac('sha1',token).update(texto).digest('base64');
  const a=Buffer.from(esperado),b=Buffer.from(firma);return a.length===b.length&&timingSafeEqual(a,b);
}
export const xmlMensaje = texto => '<?xml version="1.0" encoding="UTF-8"?><Response>'+(texto?'<Message>'+String(texto).replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]))+'</Message>':'')+'</Response>';
export const numeroWhatsApp = valor => normalizarTelefono(String(valor||'').replace(/^whatsapp:/,''));
export const esAdminBot = (numero,env=process.env) => configuracionBot(env).admins.includes(numero);
export function mensajePaseBot(grupo) {
  return `¡Hola, ${grupo.principal}! Tu pase para la boda de Paola y Edgar es para ${grupo.cantidad} ${grupo.cantidad===1?'persona':'personas'}.\n${grupo.mesas}\nDescarga tu pase y presenta su QR en recepción:\n${grupo.url}\nPara dejar de recibir mensajes, escribe BAJA.`;
}
export function claveEnvio(grupo,contenido) {
  return createHash('sha256').update(JSON.stringify([grupo.id,grupo.telefono,grupo.principal,grupo.cantidad,grupo.mesas,grupo.url,contenido])).digest('hex');
}
export function huellaLote(grupos,contenido) {
  return createHash('sha256').update(JSON.stringify(grupos.map(g=>claveEnvio(g,contenido)).sort())).digest('hex');
}
export async function prepararBot(sql) {
  await sql`CREATE TABLE IF NOT EXISTS bot_whatsapp_config (id INTEGER PRIMARY KEY,numero TEXT NOT NULL,admins JSONB NOT NULL)`;
  await sql`ALTER TABLE bot_whatsapp_config ADD COLUMN IF NOT EXISTS proveedor TEXT NOT NULL DEFAULT 'twilio'`;
  await sql`CREATE TABLE IF NOT EXISTS bot_whatsapp_bajas (telefono TEXT PRIMARY KEY,fecha TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
  await sql`CREATE TABLE IF NOT EXISTS bot_whatsapp_envios (
    clave TEXT PRIMARY KEY, grupo_id UUID NOT NULL, telefono TEXT NOT NULL,
    estado TEXT NOT NULL, sid TEXT UNIQUE, error TEXT, fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actualizado TIMESTAMPTZ NOT NULL DEFAULT NOW(), consentimiento TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE TABLE IF NOT EXISTS bot_whatsapp_recibidos (sid TEXT PRIMARY KEY,respuesta TEXT NOT NULL,fecha TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
  await sql`ALTER TABLE bot_whatsapp_recibidos ADD COLUMN IF NOT EXISTS estado TEXT NOT NULL DEFAULT 'completado'`;
  await sql`CREATE TABLE IF NOT EXISTS bot_whatsapp_estados (sid TEXT PRIMARY KEY,estado TEXT NOT NULL,orden INTEGER NOT NULL,error TEXT)`;
}
export async function entornoBot(sql) {
  const rows=await sql`SELECT numero,admins,proveedor FROM bot_whatsapp_config WHERE id=1`;
  return {...process.env,WHATSAPP_PROVEEDOR:process.env.WHATSAPP_PROVEEDOR||rows[0]?.proveedor,
    WHATSAPP_BOT_NUMERO:process.env.WHATSAPP_BOT_NUMERO||rows[0]?.numero,
    WHATSAPP_ADMIN_NUMEROS:process.env.WHATSAPP_ADMIN_NUMEROS||rows[0]?.admins?.join(',')};
}
export async function responderBot(sql,texto,numero,cola,env=process.env) {
  let comando=normalizarNombre(texto).replace(/[?!]/g,'');
  if(['baja','stop','cancelar'].includes(comando)) {
    await sql`INSERT INTO bot_whatsapp_bajas(telefono) VALUES(${numero}) ON CONFLICT(telefono) DO NOTHING`;
    return 'No recibirás más envíos del bot. Puedes seguir consultando tu pase desde el enlace que ya tienes.';
  }
  if(esAdminBot(numero,env)) {
    const busqueda=comando.match(/^(?:pase|buscar pase)(?: de)?\s+(.+)$/);
    if(busqueda) {
      const nombre=busqueda[1].trim();
      if(nombre.length<3)return 'Escribe PASE seguido de un nombre más completo, por ejemplo: PASE Gerardo Flores.';
      const nombres=g=>[g.principal,...(g.integrantes||[])].map(normalizarNombre);
      const exactos=cola.filter(g=>nombres(g).includes(nombre));
      const palabras=nombre.split(' ');
      const encontrados=exactos.length?exactos:cola.filter(g=>nombres(g).some(n=>palabras.every(p=>n.split(' ').includes(p))));
      if(!encontrados.length)return 'No encontré un grupo con ese nombre. Escribe PASE y el nombre completo del titular o de uno de sus acompañantes.';
      if(encontrados.length>1)return `Encontré ${encontrados.length} grupos. Escribe PASE y un nombre más completo para identificarlo:\n`+encontrados.slice(0,10).map(g=>g.principal).join('\n');
      const g=encontrados[0];
      if(!g.url)return 'Encontré el grupo, pero todavía no tiene un pase digital disponible. Revísalo en Administrar pases.';
      return `Pase del grupo de ${g.principal}\n${g.cantidad} personas · ${g.mesas}\n${g.url}\nPuedes compartir este enlace con el líder del grupo.`;
    }
    if(/confirmad/.test(comando))comando='confirmados';
    else if(/llegad|llegaron/.test(comando))comando='llegadas';
    else if(/pendient/.test(comando))comando='pendientes';
    if(['resumen','confirmados','avance','avances','cuantos confirmados','cuantos van','pendientes','mesas','llegadas','quienes llegaron'].includes(comando)) {
      const [r]=await sql`SELECT count(*) FILTER(WHERE activo)::int AS confirmados,
        count(*) FILTER(WHERE activo AND mesa IS NOT NULL)::int AS con_mesa,
        count(*) FILTER(WHERE activo AND mesa IS NULL)::int AS pendientes,
        count(*) FILTER(WHERE activo AND to_jsonb(p)->>'fecha_entrada' IS NOT NULL)::int AS llegadas
        FROM pases_boda p WHERE nombre !~* '^PRUEBA([[:space:]]|$)'`;
      if(['llegadas','quienes llegaron'].includes(comando)) {
        const personas=await sql`SELECT nombre FROM pases_boda p WHERE activo AND to_jsonb(p)->>'fecha_entrada' IS NOT NULL AND nombre !~* '^PRUEBA([[:space:]]|$)' ORDER BY to_jsonb(p)->>'fecha_entrada' DESC LIMIT 15`;
        return `Han llegado ${r.llegadas} personas.\n`+(personas.length?'Últimas llegadas:\n'+personas.map(p=>p.nombre).join('\n'):'Todavía no se registran llegadas.');
      }
      if(comando==='pendientes')return `${r.pendientes} personas sin mesa.\n`+cola.filter(g=>!g.listo).map(g=>g.principal+': '+g.motivo).slice(0,20).join('\n');
      if(comando==='mesas')return 'Acomodo actual:\n'+cola.map(g=>g.principal+': '+g.mesas).slice(0,25).join('\n')+'\nLista completa: https://paola-edgar.vercel.app/administrar-pases';
      return `Paola y Edgar · Avances\nConfirmados: ${r.confirmados}\nCon mesa: ${r.con_mesa}\nSin mesa: ${r.pendientes}\nLlegaron: ${r.llegadas}\nGrupos con pase y teléfono: ${cola.filter(g=>g.listo).length}\nDatos consultados en este momento.`;
    }
    if(!['mi pase','pase'].includes(comando))return 'Puedes escribir: RESUMEN, CONFIRMADOS, PENDIENTES, MESAS o LLEGADAS. Para buscar cualquier grupo: PASE seguido del nombre del titular o acompañante. Para recuperar tu pase: MI PASE.';
  }
  if(['mi pase','pase','mesa','mi mesa','hola','menu','ayuda'].includes(comando)||/\bpase\b/.test(comando)) {
    const propios=cola.filter(g=>g.telefono===numero);
    if(!propios.length)return '¡Hola! Somos el bot de la boda de Paola y Edgar. Este número no tiene un pase vinculado. Comunícate con los novios para revisar el teléfono de tu grupo.';
    return propios.map(g=>`${g.principal} · ${g.cantidad} personas\n${g.mesas}\n${g.url}`).join('\n\n');
  }
  return '¡Hola! Para consultar tu mesa y recuperar el pase de tu grupo, escribe MI PASE. Para dejar de recibir envíos, escribe BAJA.';
}

export async function enviarPaseTwilio(grupo,env=process.env,fetcher=fetch) {
  const config=configuracionBot(env);if(!config.listo)throw new Error('BOT_NO_CONFIGURADO');
  const variables={'1':grupo.principal,'2':String(grupo.cantidad),'3':grupo.mesas,'4':grupo.url};
  const form=new URLSearchParams({From:'whatsapp:+'+config.numero,To:'whatsapp:+'+grupo.telefono,ContentSid:env.TWILIO_CONTENT_SID,ContentVariables:JSON.stringify(variables),StatusCallback:webhookBoda});
  const response=await fetcher(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`,{method:'POST',headers:{Authorization:'Basic '+Buffer.from(env.TWILIO_ACCOUNT_SID+':'+env.TWILIO_AUTH_TOKEN).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:form,signal:AbortSignal.timeout(8000)});
  const data=await response.json();
  if(!response.ok)throw Object.assign(new Error('TWILIO_'+(Number(data.code)||response.status)),{rechazado:true});
  if(!/^SM[a-f0-9]{32}$/i.test(data.sid))throw new Error('RESPUESTA_INCIERTA');
  return data.sid;
}
