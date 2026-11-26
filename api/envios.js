import { neon } from '@neondatabase/serverless';
import { autorizarRecepcion } from '../lib/recepcion.js';
import { importarDirectorio, leerDirectorioExcel, leerEnvios, prepararDirectorio } from '../lib/envios.js';

export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store'); res.setHeader('X-Robots-Tag','noindex,nofollow');
  if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).json({error:'Método no permitido.'});}
  if(!autorizarRecepcion(req.headers.authorization,process.env.RECEPCION_CLAVE))return res.status(401).json({error:'La clave de recepción no es correcta.'});
  let body;
  try {body=typeof req.body==='string'?JSON.parse(req.body):req.body;}catch{return res.status(400).json({error:'Solicitud inválida.'});}
  if(!['listar','importar','vincular'].includes(body?.accion))return res.status(400).json({error:'Acción inválida.'});
  const connection=process.env.DATABASE_URL||process.env.POSTGRES_URL;
  if(!connection)return res.status(503).json({error:'No pudimos conectar con la base de datos.'});
  try {
    const sql=neon(connection);
    if(body.accion==='importar') {
      if(typeof body.archivo!=='string'||body.archivo.length>5500000)return res.status(400).json({error:'Archivo inválido o demasiado grande.'});
      let filas;
      try {filas=await leerDirectorioExcel(Buffer.from(body.archivo,'base64'));}
      catch(error){return res.status(400).json({error:error.message});}
      await importarDirectorio(sql,filas);
    }
    if(body.accion==='vincular') {
      if(typeof body.id!=='string'||!/^[a-f0-9-]{36}$/i.test(body.id)||typeof body.fuenteId!=='string'||body.fuenteId.length>60)return res.status(400).json({error:'Selecciona un grupo y contacto válidos.'});
      await prepararDirectorio(sql);
      const rows=await sql`INSERT INTO contactos_grupos_boda (confirmacion_id,fuente_id)
        SELECT c.id,d.fuente_id FROM confirmaciones_boda c CROSS JOIN directorio_envios_boda d
        WHERE c.id=${body.id} AND d.fuente_id=${body.fuenteId}
        AND EXISTS (SELECT 1 FROM pases_boda p WHERE p.confirmacion_id=c.id AND p.activo)
        ON CONFLICT(confirmacion_id) DO UPDATE SET fuente_id=EXCLUDED.fuente_id RETURNING confirmacion_id`;
      if(!rows.length)return res.status(404).json({error:'No encontramos ese contacto o grupo activo.'});
    }
    return res.json({ok:true,...await leerEnvios(sql)});
  }catch(error){console.error('No se pudo preparar el directorio de envíos.');return res.status(error.status||503).json({error:error.status?error.message:'No pudimos preparar los envíos. Intenta nuevamente.'});}
}
