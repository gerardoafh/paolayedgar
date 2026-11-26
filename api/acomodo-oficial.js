import { neon } from '@neondatabase/serverless';
import { randomUUID,randomBytes,createHash } from 'node:crypto';
import { autorizarRecepcion } from '../lib/recepcion.js';
import { prepararMesas,prepararHistorialMesas,obtenerConfiguracionMesas,leerPasesMesas,detalleMovimiento } from '../lib/mesas.js';
import { prepararAcomodoOficial } from '../lib/acomodo-oficial.js';

export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).json({error:'Método no permitido.'});
  if(!autorizarRecepcion(req.headers.authorization,process.env.RECEPCION_CLAVE))return res.status(401).json({error:'Acceso no autorizado.'});
  try {
    const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
    if(!['previsualizar','aplicar'].includes(body?.accion))return res.status(400).json({error:'Acción inválida.'});
    const sql=neon(process.env.DATABASE_URL||process.env.POSTGRES_URL);
    await prepararMesas(sql);await prepararHistorialMesas(sql);await obtenerConfiguracionMesas(sql);
    await sql`CREATE TABLE IF NOT EXISTS importaciones_acomodo_boda (huella TEXT PRIMARY KEY,revision INTEGER NOT NULL,fecha TIMESTAMPTZ DEFAULT NOW())`;
    const fuenteHash=createHash('sha256').update(JSON.stringify(body.mesas)).digest('hex');
    const aplicado=await sql`SELECT revision FROM importaciones_acomodo_boda WHERE huella=${fuenteHash}`;
    if(aplicado.length)return res.json({ok:true,yaAplicado:true,revision:aplicado[0].revision});
    const [version]=await sql`SELECT revision FROM control_mesas_boda WHERE id=1`;
    const pases=await leerPasesMesas(sql), plan=prepararAcomodoOficial(body.mesas,pases);
    const resumen={huella:plan.huella,mesas:plan.configuracion.length,capacidad:plan.configuracion.reduce((s,m)=>s+m.capacidad,0),asignados:plan.cambios.filter(p=>p.mesa).length,nuevos:plan.nuevos,reservas:plan.configuracion.flatMap(m=>m.padres).length,pendientes:plan.pendientes};
    if(body.accion==='previsualizar')return res.json({ok:true,...resumen});
    if(body.huella!==plan.huella)return res.status(409).json({error:'Los pases cambiaron. Genera otra vista previa.'});
    const nuevos=plan.nuevos.map(p=>({...p,id:randomUUID(),grupo:randomUUID(),token:randomBytes(32).toString('hex')}));
    const historial=detalleMovimiento(pases,plan.cambios.filter(c=>pases.find(p=>p.id===c.id).mesa!==c.mesa).map(c=>({id:c.id,hasta:c.mesa})));
    const rows=await sql`WITH permiso AS (
      UPDATE control_mesas_boda SET revision=revision+1 WHERE id=1 AND revision=${version.revision}
      AND (SELECT count(*) FROM pases_boda WHERE activo)= ${pases.length}
      AND NOT EXISTS(SELECT 1 FROM importaciones_acomodo_boda WHERE huella=${fuenteHash}) RETURNING revision
    ), config AS (
      INSERT INTO configuracion_mesas_boda(id,mesas) SELECT 1,${JSON.stringify(plan.configuracion)}::jsonb FROM permiso
      ON CONFLICT(id) DO UPDATE SET mesas=EXCLUDED.mesas
    ), cambios AS (
      SELECT * FROM jsonb_to_recordset(${JSON.stringify(plan.cambios)}::jsonb) AS a(id UUID,mesa SMALLINT)
    ), actualizados AS (
      UPDATE pases_boda p SET mesa=c.mesa,mesa_manual=COALESCE(c.mesa,0) FROM cambios c
      WHERE p.id=c.id AND p.activo AND EXISTS(SELECT 1 FROM permiso) RETURNING p.id
    ), nuevos AS (
      SELECT * FROM jsonb_to_recordset(${JSON.stringify(nuevos)}::jsonb) AS a(id UUID,grupo UUID,token TEXT,nombre TEXT,mesa SMALLINT)
    ), confirmaciones AS (
      INSERT INTO confirmaciones_boda(id,nombres,numero_invitados,relacion,whatsapp_destino)
      SELECT grupo,jsonb_build_array(nombre),1,'Por clasificar','528135910620' FROM nuevos WHERE EXISTS(SELECT 1 FROM permiso) RETURNING id
    ), pases_nuevos AS (
      INSERT INTO pases_boda(id,confirmacion_id,posicion,nombre,token,mesa,mesa_manual)
      SELECT n.id,n.grupo,0,n.nombre,n.token,n.mesa,n.mesa FROM nuevos n JOIN confirmaciones c ON c.id=n.grupo
    ), historial AS (
      INSERT INTO movimientos_mesas_boda(revision,personas) SELECT revision,${JSON.stringify(historial)}::jsonb FROM permiso
    ), importacion AS (
      INSERT INTO importaciones_acomodo_boda(huella,revision) SELECT ${fuenteHash},revision FROM permiso
    ) SELECT revision FROM permiso`;
    if(!rows.length)return res.status(409).json({error:'Hubo otro cambio. Repite la vista previa.'});
    return res.json({ok:true,...resumen,revision:rows[0].revision});
  } catch(error){console.error('Importación de acomodo:',error.message);return res.status(error.status||503).json({error:error.status?error.message:'No se pudo aplicar el acomodo.'});}
}
