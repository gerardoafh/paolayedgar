import { neon } from '@neondatabase/serverless';
import { autorizarRecepcion } from '../lib/recepcion.js';
import { ejecutarAutomatico } from '../lib/bot-automatico.js';

export const config={maxDuration:60};
export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Robots-Tag','noindex,nofollow');
  if(req.method!=='POST')return res.status(405).end();
  if(!autorizarRecepcion(req.headers.authorization,process.env.CRON_SECRET))return res.status(401).end();
  if(process.env.VERCEL_ENV&&process.env.VERCEL_ENV!=='production')return res.status(403).end();
  try {
    const sql=neon(process.env.DATABASE_URL||process.env.POSTGRES_URL);
    const r=await ejecutarAutomatico(sql);
    return res.json({ok:true,estado:r.estado});
  }catch{console.error('No se pudo revisar el lote automático.');return res.status(503).end();}
}
