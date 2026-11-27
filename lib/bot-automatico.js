import { randomUUID } from 'node:crypto';
import { contenidoBot,configuracionBot,claveEnvio,prepararBot,entornoBot } from './bot-boda.js';
import { consultarPlantillaMeta } from './bot-meta.js';
import { leerEnvios } from './envios.js';
import { enviarGrupoBot } from './envio-bot.js';

export async function prepararAutomatico(sql) {
  await sql`CREATE TABLE IF NOT EXISTS bot_whatsapp_automatico (
    id INTEGER PRIMARY KEY CHECK(id=1),estado TEXT NOT NULL,
    grupos JSONB NOT NULL,contenido TEXT NOT NULL,omitidos JSONB NOT NULL DEFAULT '[]',
    creado TIMESTAMPTZ NOT NULL DEFAULT NOW(),actualizado TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ultima_revision TIMESTAMPTZ,error TEXT,lease UUID,bloqueado_hasta TIMESTAMPTZ
  )`;
}
export async function resumenAutomatico(sql) {
  const [r]=await sql`SELECT a.estado,a.creado,a.actualizado,a.ultima_revision,a.error,
    jsonb_array_length(a.grupos) AS total,jsonb_array_length(a.omitidos) AS omitidos,
    (SELECT count(*)::int FROM jsonb_array_elements(a.grupos) g JOIN bot_whatsapp_envios e ON e.clave=g->>'clave'
      WHERE e.estado IN ('aceptado','enviado','entregado','leido')) AS procesados,
    (SELECT count(*)::int FROM jsonb_array_elements(a.grupos) g JOIN bot_whatsapp_envios e ON e.clave=g->>'clave'
      WHERE e.estado IN ('entregado','leido')) AS entregados,
    (SELECT count(*)::int FROM jsonb_array_elements(a.grupos) g JOIN bot_whatsapp_envios e ON e.clave=g->>'clave'
      WHERE e.estado IN ('error','verificar')) AS errores
    FROM bot_whatsapp_automatico a WHERE a.id=1`;
  return r||null;
}
export async function armarAutomatico(sql,grupos,contenido) {
  const seleccion=grupos.map(g=>({id:g.id,clave:claveEnvio(g,contenido)}));
  const rows=await sql`INSERT INTO bot_whatsapp_automatico(id,estado,grupos,contenido)
    VALUES(1,'esperando_aprobacion',${JSON.stringify(seleccion)}::jsonb,${contenido})
    ON CONFLICT(id) DO UPDATE SET estado='esperando_aprobacion',grupos=EXCLUDED.grupos,contenido=EXCLUDED.contenido,
      omitidos='[]'::jsonb,creado=NOW(),actualizado=NOW(),ultima_revision=NULL,error=NULL,lease=NULL,bloqueado_hasta=NULL
    WHERE bot_whatsapp_automatico.estado IN ('desactivado','completado','requiere_revision')
      AND (bot_whatsapp_automatico.bloqueado_hasta IS NULL OR bot_whatsapp_automatico.bloqueado_hasta<NOW())
    RETURNING id`;
  return !!rows.length;
}
export async function ejecutarAutomatico(sql,opciones={}) {
  await prepararBot(sql);await prepararAutomatico(sql);
  const lease=randomUUID();
  const [trabajo]=await sql`UPDATE bot_whatsapp_automatico SET lease=${lease},bloqueado_hasta=NOW()+INTERVAL '90 seconds',ultima_revision=NOW()
    WHERE id=1 AND estado IN ('esperando_aprobacion','enviando')
      AND (bloqueado_hasta IS NULL OR bloqueado_hasta<NOW()) RETURNING *`;
  if(!trabajo)return {estado:'sin_trabajo'};
  const terminar=async(estado,error=null,omitidos=trabajo.omitidos)=>{
    await sql`UPDATE bot_whatsapp_automatico SET estado=${estado},error=${error},omitidos=${JSON.stringify(omitidos)}::jsonb,
      actualizado=NOW(),lease=NULL,bloqueado_hasta=NULL WHERE id=1 AND lease=${lease} AND estado IN ('esperando_aprobacion','enviando')`;
    return {estado,...await resumenAutomatico(sql)};
  };
  try {
    const env=opciones.env||await entornoBot(sql),contenido=contenidoBot(env);
    if(env.WHATSAPP_PROVEEDOR!=='meta'||!configuracionBot(env).listo)return terminar('requiere_revision','Configuración de WhatsApp incompleta.');
    if(contenido!==trabajo.contenido)return terminar('requiere_revision','La configuración de la plantilla cambió. Revisa el lote.');
    const plantilla=await (opciones.consultarPlantilla||consultarPlantillaMeta)(env);
    if(!plantilla.aprobada)return terminar(['PENDING','NO_VERIFICADA'].includes(plantilla.estado)?'esperando_aprobacion':'requiere_revision',
      plantilla.estado==='PENDING'?null:'Estado de plantilla: '+plantilla.estado);
    const {cola}=await (opciones.leerGrupos||leerEnvios)(sql),porId=new Map(cola.map(g=>[g.id,g]));
    const omitidos=new Set(trabajo.omitidos),fin=Date.now()+(opciones.presupuestoMs??40000);
    for(const item of trabajo.grupos) {
      if(Date.now()>=fin)break;
      const [activo]=await sql`SELECT id FROM bot_whatsapp_automatico WHERE id=1 AND lease=${lease} AND estado IN ('esperando_aprobacion','enviando')`;
      if(!activo)return {estado:'desactivado'};
      if(omitidos.has(item.clave))continue;
      const [previo]=await sql`SELECT estado FROM bot_whatsapp_envios WHERE clave=${item.clave}`;
      if(previo) {
        if(['aceptado','enviado','entregado','leido'].includes(previo.estado))continue;
        return terminar('requiere_revision','Hay un envío con error o resultado incierto. No se repetirá automáticamente.',[...omitidos]);
      }
      const g=porId.get(item.id);
      if(!g||!g.listo||claveEnvio(g,contenido)!==item.clave)return terminar('requiere_revision','Cambió un grupo, su teléfono, pase o mesa. Revisa el lote.',[...omitidos]);
      const baja=await sql`SELECT telefono FROM bot_whatsapp_bajas WHERE telefono=${g.telefono}`;
      if(baja.length){omitidos.add(item.clave);continue;}
      const resultado=await (opciones.enviar||enviarGrupoBot)(sql,g,item.clave,env);
      if(['error','verificar'].includes(resultado.estado))return terminar('requiere_revision','WhatsApp rechazó un envío o su resultado es incierto. Revisa el panel.',[...omitidos]);
    }
    await sql`UPDATE bot_whatsapp_automatico SET omitidos=${JSON.stringify([...omitidos])}::jsonb WHERE id=1 AND lease=${lease}`;
    const resumen=await resumenAutomatico(sql);
    if(resumen.errores)return terminar('requiere_revision','Hay mensajes con error; revisa sus estados en el panel.',[...omitidos]);
    return terminar(resumen.procesados+omitidos.size===trabajo.grupos.length?'completado':'enviando',null,[...omitidos]);
  }catch{
    // Se libera el trabajo, pero no las reclamaciones de mensajes: un siguiente
    // intento detectará cualquier resultado incierto antes de volver a enviar.
    await terminar('requiere_revision','No se pudo completar la revisión. Comprueba el panel antes de continuar.');
    return {estado:'requiere_revision'};
  }
}
