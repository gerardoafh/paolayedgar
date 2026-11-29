import { claveEnvio, contenidoBot } from './bot-boda.js';
import { consultarPlantillaMeta, enviarMensajeMeta } from './bot-meta.js';
import { enviarGrupoBot } from './envio-bot.js';
import { leerEnvios } from './envios.js';

export const inicioFotos = Date.parse('2026-11-29T18:00:00-06:00');
const plantilla = 'fotos_boda_paola_edgar';
const imagen = 'https://paola-edgar.vercel.app/assets/qr-fotos-estilo-pase.png';
const prefijo = plantilla + ':2026-11-29:';

export function consultarAprobacionFotos(env) {
  return consultarPlantillaMeta({ ...env, META_TEMPLATE_NAME: plantilla, META_TEMPLATE_LANGUAGE: 'es_MX' });
}

export async function enviarLoteFotos(sql, env) {
  if (env.WHATSAPP_PROVEEDOR !== 'meta') return { estado: 'proveedor_incorrecto' };
  const aprobacion = await consultarAprobacionFotos(env);
  if (!aprobacion.aprobada) return { estado: aprobacion.estado };

  const { cola } = await leerEnvios(sql);
  const entregas = await sql`SELECT clave FROM bot_whatsapp_envios
    WHERE estado IN ('aceptado','enviado','entregado','leido')`;
  const claves = new Set(entregas.map(({ clave }) => clave));
  const grupos = cola.filter(grupo => claves.has(claveEnvio(grupo, contenidoBot(env))));
  if (grupos.length !== 95) return { estado: 'lote_requiere_revision', total: grupos.length };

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
      enviarGrupoBot(sql, grupo, prefijo + grupo.id, env, enviar)));
    for (const { estado } of bloque) resultados[estado] = (resultados[estado] || 0) + 1;
  }
  return { estado: 'procesado', resultados };
}

export async function responderComandoFotos(sql, comando, env) {
  if (comando === 'ESTADO FOTOS') {
    const { aprobada, estado } = await consultarAprobacionFotos(env);
    return aprobada ? 'Meta aprobó la plantilla de fotos. Puedes escribir ENVIAR FOTOS.' :
      'La plantilla de fotos todavía no está lista para enviar. Estado de Meta: ' + estado + '.';
  }
  if (process.env.VERCEL_ENV !== 'production' || Date.now() >= inicioFotos + 10 * 60_000) {
    return 'El horario autorizado para adelantar este envío ya no está disponible.';
  }
  const resultado = await enviarLoteFotos(sql, env);
  if (resultado.estado === 'lote_requiere_revision') {
    return 'El lote requiere revisión. Encontré ' + resultado.total + ' de los 95 grupos esperados.';
  }
  if (resultado.estado !== 'procesado') {
    return 'No se inició el envío de fotos. Estado: ' + resultado.estado + '.';
  }
  const { aceptado = 0, sin_reclamar = 0, error = 0, verificar = 0 } = resultado.resultados;
  return 'QR de fotos: ' + aceptado + ' aceptados por WhatsApp, ' + sin_reclamar +
    ' ya procesados o con baja, ' + (error + verificar) + ' con error o pendientes de verificación.';
}
