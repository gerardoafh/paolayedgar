import { neon } from '@neondatabase/serverless';
import { claveEnvio, contenidoBot, entornoBot, prepararBot } from '../lib/bot-boda.js';
import { consultarPlantillaMeta, enviarMensajeMeta } from '../lib/bot-meta.js';
import { enviarGrupoBot } from '../lib/envio-bot.js';
import { leerEnvios } from '../lib/envios.js';
import { autorizarRecepcion } from '../lib/recepcion.js';

const inicio = Date.parse('2026-11-29T18:00:00-06:00');
const plantilla = 'fotos_boda_paola_edgar';
const imagen = 'https://paola-edgar.vercel.app/assets/qr-fotos-estilo-pase.png';
const prefijo = plantilla + ':2026-11-29:';

export const config = { maxDuration: 300 };

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).end();
  if (!autorizarRecepcion(req.headers.authorization, process.env.CRON_SECRET)) return res.status(401).end();
  if (process.env.VERCEL_ENV !== 'production') return res.status(403).end();
  const ahora = Date.now();
  if (ahora < inicio || ahora >= inicio + 10 * 60_000) return res.status(409).json({ estado: 'fuera_de_horario' });

  try {
    const sql = neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
    await prepararBot(sql);
    const env = await entornoBot(sql);
    if (env.WHATSAPP_PROVEEDOR !== 'meta') return res.status(409).json({ estado: 'proveedor_incorrecto' });
    const envFotos = { ...env, META_TEMPLATE_NAME: plantilla, META_TEMPLATE_LANGUAGE: 'es_MX' };
    const aprobacion = await consultarPlantillaMeta(envFotos);
    if (!aprobacion.aprobada) return res.status(409).json({ estado: aprobacion.estado });

    const { cola } = await leerEnvios(sql);
    const entregas = await sql`SELECT clave FROM bot_whatsapp_envios
      WHERE estado IN ('aceptado','enviado','entregado','leido')`;
    const claves = new Set(entregas.map(({ clave }) => clave));
    const grupos = cola.filter(grupo => claves.has(claveEnvio(grupo, contenidoBot(env))));
    if (grupos.length !== 95) return res.status(409).json({ estado: 'lote_requiere_revision', total: grupos.length });

    const enviar = (grupo, entorno) => enviarMensajeMeta(grupo.telefono, {
      type: 'template',
      template: {
        name: plantilla,
        language: { code: 'es_MX' },
        components: [{ type: 'header', parameters: [{ type: 'image', image: { link: imagen } }] }]
      }
    }, entorno);

    const resultados = {};
    for (let i = 0; i < grupos.length; i += 8) {
      const bloque = await Promise.all(grupos.slice(i, i + 8).map(grupo =>
        enviarGrupoBot(sql, grupo, prefijo + grupo.id, envFotos, enviar)));
      for (const { estado } of bloque) resultados[estado] = (resultados[estado] || 0) + 1;
    }
    return res.json({ estado: 'procesado', resultados });
  } catch {
    console.error('Falló la ejecución del lote de fotos de la boda.');
    return res.status(503).end();
  }
}
