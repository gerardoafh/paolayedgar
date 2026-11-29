import { enviarPaseTwilio } from './bot-boda.js';
import { enviarPaseMeta } from './bot-meta.js';

// Una misma versión del pase se reclama antes de llamar al proveedor. Si la
// respuesta es incierta, conservar la reclamación impide reenviar por accidente.
export async function enviarGrupoBot(sql,grupo,clave,env,
  enviar=env.WHATSAPP_PROVEEDOR==='meta'?enviarPaseMeta:enviarPaseTwilio) {
  const rows=await sql`INSERT INTO bot_whatsapp_envios(clave,grupo_id,telefono,estado)
    SELECT ${clave},${grupo.id},${grupo.telefono},'enviando'
    WHERE NOT EXISTS(SELECT 1 FROM bot_whatsapp_bajas WHERE telefono=${grupo.telefono})
    ON CONFLICT(clave) DO NOTHING RETURNING clave`;
  if(!rows.length)return {id:grupo.id,estado:'sin_reclamar'};
  try {
    const sid=await enviar(grupo,env);
    await sql`UPDATE bot_whatsapp_envios SET sid=${sid},
      estado=COALESCE((SELECT estado FROM bot_whatsapp_estados WHERE sid=${sid}),'aceptado'),
      error=(SELECT error FROM bot_whatsapp_estados WHERE sid=${sid}),actualizado=NOW() WHERE clave=${clave}`;
    return {id:grupo.id,estado:'aceptado'};
  }catch(error){
    const estado=error.rechazado?'error':'verificar';
    const detalle=error.rechazado&&/^(?:META|TWILIO)_\d+$/.test(error.message)?error.message:'Comprueba este envío con el proveedor antes de reenviar.';
    await sql`UPDATE bot_whatsapp_envios SET estado=${estado},error=${detalle},actualizado=NOW() WHERE clave=${clave}`;
    return {id:grupo.id,estado};
  }
}
