import { neon } from '@neondatabase/serverless';
import { autorizarRecepcion } from '../lib/recepcion.js';
import { leerEnvios,normalizarTelefono } from '../lib/envios.js';
import { contenidoBot,entornoBot,configuracionBot,prepararBot,claveEnvio,huellaLote,mensajePaseBot,responderBot } from '../lib/bot-boda.js';

import { consultarPlantillaMeta } from '../lib/bot-meta.js';
import { prepararAutomatico,resumenAutomatico,armarAutomatico } from '../lib/bot-automatico.js';
import { enviarGrupoBot } from '../lib/envio-bot.js';

export const config={maxDuration:60};
export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Robots-Tag','noindex,nofollow');
  if(req.method!=='POST')return res.status(405).json({error:'Método no permitido.'});
  if(!autorizarRecepcion(req.headers.authorization,process.env.RECEPCION_CLAVE))return res.status(401).json({error:'Clave incorrecta.'});
  try {
    const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
    if(!['estado','diagnostico','configurar','previsualizar','enviar','consulta','armar_automatico','cancelar_automatico'].includes(body?.accion))return res.status(400).json({error:'Acción inválida.'});
    const sql=neon(process.env.DATABASE_URL||process.env.POSTGRES_URL);await prepararBot(sql);
    await prepararAutomatico(sql);
    if(body.accion==='cancelar_automatico') {
      await sql`UPDATE bot_whatsapp_automatico SET estado='desactivado',actualizado=NOW() WHERE id=1 AND estado IN ('esperando_aprobacion','enviando')`;
      return res.json({ok:true,automatico:await resumenAutomatico(sql)});
    }
    if(body.accion==='diagnostico') {
      const [recibidos,entregas]=await Promise.all([
        sql`SELECT fecha,estado FROM bot_whatsapp_recibidos ORDER BY fecha DESC LIMIT 10`,
        sql`SELECT estado,error,count(*)::int AS cantidad FROM bot_whatsapp_estados GROUP BY estado,error`
      ]);
      return res.json({ok:true,recibidos,entregas});
    }
    if(body.accion==='configurar') {
      const numero=normalizarTelefono(body.numero),novia=normalizarTelefono(body.novia);
      if(!numero||!novia||numero===novia)return res.status(400).json({error:'Indica dos números válidos distintos.'});
      const proveedor=body.proveedor||'twilio';
      if(!['meta','twilio'].includes(proveedor))return res.status(400).json({error:'Proveedor inválido.'});
      await sql`INSERT INTO bot_whatsapp_config(id,numero,admins,proveedor) VALUES(1,${numero},${JSON.stringify([novia])}::jsonb,${proveedor}) ON CONFLICT(id) DO UPDATE SET numero=EXCLUDED.numero,admins=EXCLUDED.admins,proveedor=EXCLUDED.proveedor`;
    }
    const env=await entornoBot(sql),conexion=configuracionBot(env),{cola}=await leerEnvios(sql);
    if(conexion.listo&&conexion.proveedor==='meta'&&['estado','configurar','enviar'].includes(body.accion)) {
      const plantilla=await consultarPlantillaMeta(env);
      conexion.plantillaEstado=plantilla.estado;
      if(!plantilla.aprobada){conexion.listo=false;conexion.faltan.push('Plantilla de pases aprobada por Meta');}
    }
    const contenido=contenidoBot(env);
    const [envios,bajas]=await Promise.all([sql`SELECT clave,estado,error FROM bot_whatsapp_envios`,sql`SELECT telefono FROM bot_whatsapp_bajas`]);
    const porClave=new Map(envios.map(e=>[e.clave,e]));
    const grupos=cola.map(g=>{
      const envio=porClave.get(claveEnvio(g,contenido)),baja=bajas.some(b=>b.telefono===g.telefono);
      return {...g,estadoBot:baja?'baja':envio?.estado||'sin_enviar',errorBot:envio?.error||'',puedeEnviar:g.listo&&!baja&&!envio};
    });
    if(['estado','configurar'].includes(body.accion))return res.json({ok:true,conexion:{listo:conexion.listo,proveedor:conexion.proveedor,numero:conexion.numero,faltan:conexion.faltan,plantillaEstado:conexion.plantillaEstado},grupos,automatico:await resumenAutomatico(sql)});
    if(body.accion==='consulta') {
      // El simulador usa la autenticación del panel; nunca acepta un teléfono de administrador del cliente.
      const numero=conexion.admins[0]||'528100000000';
      const permitidas=['resumen','confirmados','pendientes','mesas','llegadas'];
      if(!permitidas.includes(body.texto))return res.status(400).json({error:'Selecciona una consulta válida.'});
      const respuesta=await responderBot(sql,body.texto,numero,cola,{...env,WHATSAPP_ADMIN_NUMEROS:numero});
      return res.json({ok:true,respuesta});
    }
    if(!Array.isArray(body.ids)||!body.ids.length||body.ids.length>150||new Set(body.ids).size!==body.ids.length)return res.status(400).json({error:'Selecciona los grupos destinatarios.'});
    const seleccion=body.ids.map(id=>grupos.find(g=>g.id===id));
    if(seleccion.some(g=>!g||!g.listo||g.estadoBot==='baja'))return res.status(409).json({error:'Hay un grupo sin pase, sin teléfono o dado de baja. Actualiza la selección.'});
    const huella=huellaLote(seleccion,contenido);
    if(body.accion==='previsualizar')return res.json({ok:true,huella,total:seleccion.length,grupos:seleccion.map(g=>({id:g.id,nombre:g.principal,telefono:g.telefono,mensaje:mensajePaseBot(g),estado:g.estadoBot}))});
    if(body.accion==='armar_automatico') {
      if(!process.env.CRON_SECRET||!configuracionBot(env).listo||conexion.proveedor!=='meta')return res.status(409).json({error:'Falta configurar la programación del servidor.'});
      if(body.consentimiento!==true||body.huella!==huella||seleccion.some(g=>!g.puedeEnviar))return res.status(409).json({error:'Revisa el lote y la autorización de los destinatarios.'});
      if(!await armarAutomatico(sql,seleccion,contenido))return res.status(409).json({error:'Ya existe un lote activo. No se ha reemplazado.'});
      return res.json({ok:true,automatico:await resumenAutomatico(sql)});
    }
    if(!conexion.listo)return res.status(409).json({error:conexion.plantillaEstado?'La plantilla de pases aún no está aprobada o no se pudo verificar con Meta. Actualiza la lista antes de enviar.':'Falta conectar el número y la plantilla de WhatsApp.'});
    if(body.consentimiento!==true||body.huella!==huella)return res.status(409).json({error:'Revisa nuevamente los destinatarios, sus pases y la autorización para recibir el mensaje.'});
    const pendientes=seleccion.filter(g=>g.puedeEnviar),procesados=[];
    for(const grupo of pendientes.slice(0,3)) {
      const clave=claveEnvio(grupo,contenido);
      const resultado=await enviarGrupoBot(sql,grupo,clave,env);
      if(resultado.estado!=='sin_reclamar')procesados.push(resultado);
    }
    return res.json({ok:true,procesados,restantes:Math.max(0,pendientes.length-3)});
  }catch(error){console.error('Error del bot de boda.');return res.status(503).json({error:'No pudimos completar la operación. Actualiza el panel antes de intentar otro envío.'});}
}
