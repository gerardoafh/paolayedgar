import { neon } from '@neondatabase/serverless';
import { entornoBot, prepararBot } from '../lib/bot-boda.js';
import { enviarLoteFotos, inicioFotos } from '../lib/fotos-boda.js';
import { autorizarRecepcion } from '../lib/recepcion.js';

export const config = { maxDuration: 300 };

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).end();
  if (!autorizarRecepcion(req.headers.authorization, process.env.CRON_SECRET)) return res.status(401).end();
  if (process.env.VERCEL_ENV !== 'production') return res.status(403).end();
  const ahora = Date.now();
  if (ahora < inicioFotos || ahora >= inicioFotos + 10 * 60_000) {
    return res.status(409).json({ estado: 'fuera_de_horario' });
  }

  try {
    const sql = neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
    await prepararBot(sql);
    const resultado = await enviarLoteFotos(sql, await entornoBot(sql));
    return res.status(resultado.estado === 'procesado' ? 200 : 409).json(resultado);
  } catch {
    console.error('Falló la ejecución del lote de fotos de la boda.');
    return res.status(503).end();
  }
}
