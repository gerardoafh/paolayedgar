import ExcelJS from 'exceljs';
import { createHash } from 'node:crypto';
import { obtenerConfiguracionMesas, normalizarNombre, etiquetaMesa } from './mesas.js';

export function normalizarTelefono(valor) {
  let n = String(valor || '').replace(/\D/g,'');
  // WhatsApp puede identificar celulares mexicanos como 521 + diez dígitos.
  if (/^521\d{10}$/.test(n)) n = '52' + n.slice(3);
  if (n.length === 10) n = '52' + n;
  return /^(?:52\d{10}|1\d{10})$/.test(n) ? n : null;
}

export async function leerDirectorioExcel(buffer) {
  if (buffer.length > 4000000) throw new Error('El Excel excede el tamaño permitido.');
  const libro = new ExcelJS.Workbook(); await libro.xlsx.load(buffer);
  const hoja = libro.getWorksheet('Invitados');
  const confirmados = libro.worksheets.find(s => s.getCell('A1').text === 'Nombre completo' && s.getCell('B1').text === 'Grupo de confirmación');
  if (confirmados) return leerTelefonosConfirmados(confirmados);
  if (!hoja || hoja.rowCount > 1000 || hoja.getCell('B1').text !== 'Nombre completo') throw new Error('No encontramos la hoja Invitados del planeador.');
  const filas = [], ids = new Set();
  hoja.eachRow((row, i) => {
    if (i < 2 || !row.getCell(2).text.trim()) return;
    const nombre = [row.getCell(2).text.trim(), row.getCell(3).text.trim()].filter(Boolean).join(' ');
    const id = row.getCell(1).text.trim() || 'sin-id-' + createHash('sha256').update(normalizarNombre(nombre)).digest('hex').slice(0,24);
    if (ids.has(id)) throw new Error('Revisa los ID o nombres sin identificador repetidos del Excel.');
    ids.add(id);
    const telefonoOriginal = row.getCell(10).text.trim();
    filas.push({ fuenteId: id, nombre, titular: /^s[ií]$/i.test(row.getCell(8).text.trim()),
      telefono: normalizarTelefono(telefonoOriginal), telefonoOriginal,
      categoria: row.getCell(5).text.trim(), plan: row.getCell(6).text.trim(), fila: i });
  });
  if (!filas.length || filas.some(p => p.nombre.length > 300 || p.telefonoOriginal.length > 100 || p.fuenteId.length > 60)) throw new Error('Revisa los nombres y teléfonos del archivo.');
  return filas;
}

function leerTelefonosConfirmados(hoja) {
  if(hoja.rowCount>1000)throw new Error('El archivo contiene demasiados registros.');
  const columnas=new Map();hoja.getRow(1).eachCell((c,i)=>columnas.set(normalizarNombre(c.text),i));
  const telefonoCol=columnas.get('telefono'),codigoCol=columnas.get('codigo del pase');
  if(!telefonoCol||!codigoCol||!columnas.get('rol en el grupo'))throw new Error('Falta la columna Teléfono, Código del pase o Rol en el grupo.');
  const grupos=new Map();
  hoja.eachRow((r,i)=>{
    if(i<2)return;
    const telefonoOriginal=r.getCell(telefonoCol).text.trim();if(!telefonoOriginal)return;
    const telefono=normalizarTelefono(telefonoOriginal),grupoId=r.getCell(2).text.trim(),codigo=r.getCell(codigoCol).text.trim().toUpperCase();
    const nombre=r.getCell(1).text.trim();
    if(!telefono||!nombre||nombre.length>300||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(grupoId)||!/^[A-F0-9]{8}$/.test(codigo))throw new Error(`Revisa el teléfono o identificador de la fila ${i}.`);
    const fila={fuenteId:'telefonos-'+grupoId,grupoId,codigo,nombre,titular:true,telefono,telefonoOriginal,fila:i,categoria:r.getCell(3).text,plan:'Teléfonos de confirmados'};
    const anterior=grupos.get(grupoId);
    if(anterior&&anterior.telefono!==telefono)throw new Error(`El grupo de ${nombre} tiene teléfonos diferentes; revisa la fila ${i}.`);
    if(!anterior||r.getCell(columnas.get('rol en el grupo')).text==='Principal')grupos.set(grupoId,fila);
  });
  if(!grupos.size)throw new Error('No encontramos teléfonos para importar.');
  return [...grupos.values()];
}

export async function prepararDirectorio(sql) {
  await sql`CREATE TABLE IF NOT EXISTS directorio_envios_boda (
    fuente_id TEXT PRIMARY KEY, datos JSONB NOT NULL, importado TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE TABLE IF NOT EXISTS contactos_grupos_boda (
    confirmacion_id UUID PRIMARY KEY REFERENCES confirmaciones_boda(id),
    fuente_id TEXT NOT NULL REFERENCES directorio_envios_boda(fuente_id)
  )`;
}

export async function importarDirectorio(sql, filas) {
  await prepararDirectorio(sql);
  if(filas.some(p=>p.grupoId)) {
    if(!filas.every(p=>p.grupoId))throw new Error('No mezcles formatos de contactos.');
    const activos=await sql`SELECT id,nombre,confirmacion_id FROM pases_boda WHERE activo`;
    for(const f of filas) {
      const candidatos=activos.filter(p=>p.confirmacion_id===f.grupoId&&p.id.slice(0,8).toUpperCase()===f.codigo&&normalizarNombre(p.nombre)===normalizarNombre(f.nombre));
      if(candidatos.length!==1)throw Object.assign(new Error(`El pase de ${f.nombre} no coincide con un registro activo. Actualiza el archivo.`),{status:409});
    }
    // Directorio y vínculo se guardan juntos; no modifica pases, mesas ni confirmaciones.
    await sql`WITH nuevos AS (
      INSERT INTO directorio_envios_boda(fuente_id,datos)
      SELECT d->>'fuenteId',d FROM jsonb_array_elements(${JSON.stringify(filas)}::jsonb) d
      ON CONFLICT(fuente_id) DO UPDATE SET datos=EXCLUDED.datos,importado=NOW()
      RETURNING fuente_id,datos
    ) INSERT INTO contactos_grupos_boda(confirmacion_id,fuente_id)
      SELECT (datos->>'grupoId')::uuid,fuente_id FROM nuevos
      ON CONFLICT(confirmacion_id) DO UPDATE SET fuente_id=EXCLUDED.fuente_id`;
    return;
  }
  await sql`INSERT INTO directorio_envios_boda (fuente_id, datos)
    SELECT d->>'fuenteId', d FROM jsonb_array_elements(${JSON.stringify(filas)}::jsonb) d
    ON CONFLICT (fuente_id) DO UPDATE SET datos = EXCLUDED.datos, importado = NOW()`;
}

export async function leerEnvios(sql) {
  await prepararDirectorio(sql);
  const [directorio, pases, vinculos] = await Promise.all([
    sql`SELECT datos FROM directorio_envios_boda ORDER BY (datos->>'fila')::int`,
    sql`SELECT p.id, p.nombre, p.token, p.mesa, p.posicion, p.confirmacion_id FROM pases_boda p
      JOIN confirmaciones_boda c ON c.id = p.confirmacion_id
      WHERE p.activo AND p.nombre !~* '^PRUEBA([[:space:]]|$)'
      ORDER BY c.fecha_confirmacion, c.id, p.posicion`,
    sql`SELECT confirmacion_id, fuente_id FROM contactos_grupos_boda`
  ]);
  return crearColaEnvios(directorio.map(r=>r.datos), pases, vinculos, await obtenerConfiguracionMesas(sql));
}

export function crearColaEnvios(directorio, pases, vinculos = [], configuracion) {
  const grupos = new Map();
  for (const p of pases) {
    if (!grupos.has(p.confirmacion_id)) grupos.set(p.confirmacion_id,[]);
    grupos.get(p.confirmacion_id).push(p);
  }
  const fuentes = new Map(directorio.map(p=>[p.fuenteId,p]));
  const contactos = new Map(vinculos.map(v=>[v.confirmacion_id,fuentes.get(v.fuente_id)]));
  const principales = [...grupos.values()].map(ps=>ps[0]);
  const cola = [...grupos].map(([id, personas]) => {
    const principal=personas[0], nombreNormal=normalizarNombre(principal.nombre);
    const posibles=directorio.filter(p=>normalizarNombre(p.nombre)===nombreNormal && p.titular);
    const nombreUnico=principales.filter(p=>normalizarNombre(p.nombre)===nombreNormal).length===1;
    const contacto=contactos.get(id) || (nombreUnico && posibles.length===1 ? posibles[0] : null);
    const telefono=normalizarTelefono(contacto?.telefono);
    const pendientes=personas.filter(p=>!p.mesa).length;
    const url='https://paola-edgar.vercel.app/pase-grupo#'+principal.token;
    const mesas=[...new Set(personas.map(p=>etiquetaMesa(p.mesa,configuracion)))].join(', ');
    const mensaje=`¡Hola, ${principal.nombre}! Nos encantará verlos en nuestra boda el 29 de noviembre de 2026.\n\nPase para ${personas.length} ${personas.length===1?'persona':'personas'}\n${mesas}\n\nAbre este enlace para descargar su pase y presentar el QR en recepción:\n${url}\n\nCon cariño, Paola y Edgar.`;
    return { id, principal:principal.nombre, integrantes:personas.map(p=>p.nombre), cantidad:personas.length, mesas, url,
      fuenteId:contacto?.fuenteId || '', contacto:contacto?.nombre || '', telefono,
      listo:Boolean(telefono && !pendientes), motivo:pendientes ? `${pendientes} sin mesa` : !telefono ? 'Revisar contacto o teléfono' : 'Listo para compartir',
      whatsapp:telefono && !pendientes ? 'https://wa.me/'+telefono+'?text='+encodeURIComponent(mensaje) : null };
  });
  return { cola, directorio:directorio.map(p=>({ fuenteId:p.fuenteId,nombre:p.nombre,telefono:p.telefono,titular:p.titular })),
    resumen:{ registros:directorio.length,grupos:cola.length,listos:cola.filter(p=>p.listo).length,revision:cola.filter(p=>!p.listo).length } };
}
