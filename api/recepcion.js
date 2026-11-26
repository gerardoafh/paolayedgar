import { neon } from '@neondatabase/serverless';
import { autorizarRecepcion, extraerToken, prepararRecepcion, validarEntrada, resumenEntradas, listarLlegadas, listarPasesParaReenvio, cambiarEstadoPase } from '../lib/recepcion.js';
import { obtenerConfiguracionMesas, actualizarMesas, CONFIG_MESAS, etiquetaMesa, leerPasesMesas, prepararMesas, previsualizarCambioMesa } from '../lib/mesas.js';
import { crearReporteConfirmados } from '../lib/reporte-confirmados.js';
import { consultarGrupo, dominioPases, extraerTokenGrupo } from '../lib/pases.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Método no permitido.' }); }
  if (!process.env.RECEPCION_CLAVE) return res.status(503).json({ error: 'El acceso de recepción todavía no está configurado.' });
  if (!autorizarRecepcion(req.headers.authorization, process.env.RECEPCION_CLAVE)) {
    return res.status(401).json({ error: 'La clave de recepción no es correcta.' });
  }
  let body;
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; }
  catch { return res.status(400).json({ error: 'Solicitud inválida.' }); }
  if (!['resumen', 'llegadas', 'mesas', 'pases', 'reporte', 'reporte-mesas-pdf', 'cambiar-mesa', 'previsualizar-mesa', 'retirar', 'restaurar', 'consultar', 'registrar'].includes(body?.accion)) return res.status(400).json({ error: 'Acción inválida.' });
  const mueveMesa = ['cambiar-mesa', 'previsualizar-mesa'].includes(body.accion);
  if ((mueveMesa || ['retirar', 'restaurar'].includes(body.accion)) && (typeof body.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.id))) return res.status(400).json({ error: 'Identificador inválido.' });
  if (mueveMesa && (!Number.isInteger(body.mesa) || !CONFIG_MESAS.some(m=>m.numero===body.mesa) || typeof body.grupo !== 'boolean')) return res.status(400).json({ error: 'Revisa la mesa y las personas que deseas mover.' });
  if (body.accion === 'cambiar-mesa' && (typeof body.huella !== 'string' || !/^[a-f0-9]{64}$/.test(body.huella))) return res.status(400).json({ error: 'Revisa la vista previa antes de guardar el cambio de mesa.' });
  const connection = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!connection) return res.status(503).json({ error: 'No se pudo conectar. Intenta nuevamente.' });
  try {
    const sql = neon(connection);
    const configuracion = await obtenerConfiguracionMesas(sql);
    const tokenGrupo = ['consultar', 'registrar'].includes(body.accion) && extraerTokenGrupo(body.qr);
    if (tokenGrupo) {
      if (body.accion !== 'consultar') return res.status(400).json({ error: 'Selecciona a la persona cuya entrada quieres registrar.' });
      const grupo = await consultarGrupo(sql, tokenGrupo);
      const pase = grupo ? { estado: 'grupo', nombre: grupo[0].nombre, invitados: grupo.map(p => ({
        nombre: p.nombre, mesaTexto: etiquetaMesa(p.mesa, configuracion), llego: Boolean(p.fecha_entrada), qr: dominioPases + '/pase#' + p.token
      })) } : { estado: 'inactivo' };
      return res.json({ ok: true, pase });
    }
    if (body.accion === 'reporte-mesas-pdf') {
      const { crearReporteMesasPdf } = await import('../lib/reporte-mesas-pdf.js');
      const archivo = await crearReporteMesasPdf(await leerPasesMesas(sql), new Date(), configuracion);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'attachment; filename="acomodo-mesas-paola-edgar.pdf"');
      return res.send(archivo);
    }
    if (body.accion === 'previsualizar-mesa') return res.json({ ok: true, previa: await previsualizarCambioMesa(sql, body) });
    await prepararRecepcion(sql);
    if (['retirar', 'restaurar'].includes(body.accion)) {
      await prepararMesas(sql);
      const rows = await cambiarEstadoPase(sql, body.id, body.accion === 'restaurar');
      if (!rows.length) return res.status(404).json({ error: 'No encontramos el pase.' });
      await actualizarMesas(sql);
      return res.json({ ok: true, pase: rows[0] });
    }
    const plan = await actualizarMesas(sql, body.accion === 'cambiar-mesa' ? body : null);
    if (body.accion === 'cambiar-mesa') return res.json({ ok: true });
    if (body.accion === 'reporte') {
      const [pases, historial] = await Promise.all([
        leerPasesMesas(sql),
        sql`SELECT revision, fecha, personas FROM movimientos_mesas_boda ORDER BY revision DESC`
      ]);
      const archivo = await crearReporteConfirmados(pases, plan, historial);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="confirmados-paola-edgar.xlsx"');
      return res.send(Buffer.from(archivo));
    }
    if (body.accion === 'pases') {
      const pases = await listarPasesParaReenvio(sql, body.incluirRetirados === true);
      return res.json({ ok: true, pases: pases.map(pase => ({
        id: pase.id, nombre: pase.nombre, confirmacionId: pase.confirmacion_id, activo: pase.activo,
        relacion: pase.relacion, codigo: pase.id.slice(0, 8).toUpperCase(),
        mesa: pase.mesa, mesaManual: Boolean(pase.mesa_manual), mesaTexto: etiquetaMesa(pase.mesa, configuracion), fechaEntrada: pase.fecha_entrada,
        url: 'https://paola-edgar.vercel.app/pase#' + pase.token
      })), mesas: plan.mesas.map(m => ({ numero: m.numero, capacidad: m.capacidad, disponibles: m.disponibles, texto: etiquetaMesa(m.numero, configuracion),
        categoria: m.categoria, grupoPlano: m.grupoPlano, reservas: m.invitados.filter(p => p.reservado).map(p => p.nombre) })) });
    }
    const mesas = { mesas: plan.mesas.map(m=>({...m,texto:etiquetaMesa(m.numero,configuracion)})), pendientes: plan.pendientes, capacidad: plan.capacidad };
    if (['resumen', 'llegadas', 'mesas'].includes(body.accion)) {
      const [resumen, llegadas] = await Promise.all([resumenEntradas(sql), listarLlegadas(sql)]);
      return res.json({ ok: true, resumen, llegadas: llegadas.map(p=>({...p,mesaTexto:etiquetaMesa(p.mesa,configuracion)})), distribucion: mesas });
    }
    const token = extraerToken(body.qr);
    if (!token) return res.status(400).json({ error: 'Este QR no corresponde a un pase de esta boda.' });
    const pase = await validarEntrada(sql, token, body.accion === 'registrar');
    return res.json({ ok: true, pase: { ...pase, mesaTexto: etiquetaMesa(pase.mesa, configuracion) }, resumen: await resumenEntradas(sql), distribucion: mesas,
      ...(body.accion === 'registrar' ? { llegadas: (await listarLlegadas(sql)).map(p=>({...p,mesaTexto:etiquetaMesa(p.mesa,configuracion)})) } : {}) });
  } catch (error) {
    if (error.status === 409) return res.status(409).json({ error: error.message });
    console.error('Error en el control de recepción.');
    if (body.accion === 'reporte-mesas-pdf') return res.status(503).json({ error: 'No pudimos generar el PDF. Intenta nuevamente.' });
    return res.status(503).json({ error: 'No pudimos verificar la entrada. Revisa la conexión y vuelve a intentar.' });
  }
}
