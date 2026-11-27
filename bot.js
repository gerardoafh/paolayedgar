const $=id=>document.getElementById(id),n=(tag,text='',clase='')=>{const el=document.createElement(tag);el.textContent=text;el.className=clase;return el;};
let clave='',datos=null,previa=null,enviando=false,detener=false,seleccion=new Set();
const nombresEstado={sin_enviar:'Sin enviar',aceptado:'Aceptado por WhatsApp',enviando:'En proceso; revisar antes de repetir',enviado:'Enviado',entregado:'Entregado',leido:'Leído',error:'Error; revisar con el proveedor',no_entregado:'No entregado',verificar:'Resultado pendiente de verificar',baja:'No desea recibir mensajes'};
async function api(body){const r=await fetch('/api/bot',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+clave},body:JSON.stringify(body),signal:AbortSignal.timeout(55000)});const d=await r.json();if(r.status===401)salir();if(!r.ok)throw Error(d.error||'No pudimos consultar el bot.');return d;}
function invalidar(){previa=null;$('previa-bot').hidden=true;$('consentimiento-bot').checked=false;$('enviar-bot').disabled=true;}
function dibujar(){
  const automatico=datos.automatico,estadosAuto={esperando_aprobacion:'Esperando aprobación de Meta',enviando:'Procesando pases',completado:'Lote procesado',requiere_revision:'Detenido: requiere revisión',desactivado:'Desactivado'};
  $('automatico-bot').textContent=automatico?`${estadosAuto[automatico.estado]||automatico.estado}. ${automatico.procesados}/${automatico.total} procesados · ${automatico.entregados} entregados · ${automatico.omitidos} omitidos · ${automatico.errores} con error. ${automatico.error||''} Última revisión: ${automatico.ultima_revision?new Date(automatico.ultima_revision).toLocaleString('es-MX',{timeZone:'America/Mexico_City'}):'pendiente del primer ciclo del servidor'}.`:'No hay un lote programado.';
  $('pausar-automatico-bot').hidden=!automatico||!['esperando_aprobacion','enviando'].includes(automatico.estado);
  const meta=datos.conexion.proveedor==='meta';
  $('abrir-proveedor-bot').href=meta?'https://developers.facebook.com/apps/':'https://www.twilio.com/try-twilio';
  $('abrir-proveedor-bot').textContent=meta?'Abrir Meta for Developers':'Abrir Twilio';
  $('webhook-bot').textContent=meta?'URL para conectar Meta: https://paola-edgar.vercel.app/api/whatsapp-meta':'';
  const pendiente=datos.conexion.plantillaEstado==='PENDING';
  $('conexion-bot').textContent=datos.conexion.listo?'Conexión configurada y plantilla aprobada. Revisa el lote para iniciar un envío.':pendiente?'WhatsApp conectado. Meta está revisando la plantilla de pases.':'Envío de pases pendiente de configuración o verificación.';
  $('numero-bot').textContent=datos.conexion.numero?'Número del bot: +'+datos.conexion.numero:'Número por configurar.';
  $('falta-conexion').textContent=datos.conexion.listo?'':pendiente?'El envío en lote se habilitará cuando Meta apruebe la plantilla. Pulsa Actualizar lista para consultar su estado.':(datos.conexion.faltan||[]).join(' · ');
  const aptos=datos.grupos.filter(g=>g.puedeEnviar);$('resumen-bot').textContent=aptos.length+' grupos disponibles para enviar · '+seleccion.size+' seleccionados.';
  const q=$('buscar-bot').value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();$('destinatarios-bot').replaceChildren();
  for(const g of datos.grupos){if(!g.integrantes.join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().includes(q))continue;
    const label=n('label','','bot-destinatario'),check=n('input');check.type='checkbox';check.checked=seleccion.has(g.id);check.disabled=!g.puedeEnviar||enviando;
    check.addEventListener('change',()=>{check.checked?seleccion.add(g.id):seleccion.delete(g.id);invalidar();dibujar();});
    label.append(check,document.createTextNode(g.principal+' · '+g.cantidad+' personas'),n('small',g.mesas+' · '+(g.telefono?'+'+g.telefono:'Sin teléfono')),n('small',g.listo?(nombresEstado[g.estadoBot]||g.estadoBot):g.motivo));$('destinatarios-bot').append(label);
  }
}
async function cargar(){datos=await api({accion:'estado'});seleccion=new Set([...seleccion].filter(id=>datos.grupos.some(g=>g.id===id&&g.puedeEnviar)));dibujar();}
function salir(){clave='';datos=previa=null;seleccion.clear();$('panel-bot').hidden=true;$('acceso-bot').hidden=false;$('clave-bot').value='';$('respuesta-bot').textContent='';$('destinatarios-bot').replaceChildren();$('mensajes-bot').replaceChildren();invalidar();}
$('acceso-bot').addEventListener('submit',async e=>{e.preventDefault();clave=$('clave-bot').value;$('estado-bot').textContent='Consultando…';try{await cargar();$('acceso-bot').hidden=true;$('panel-bot').hidden=false;$('estado-bot').textContent='';}catch(e){$('estado-bot').textContent=e.message;}});
for(const comando of ['resumen','confirmados','pendientes','mesas','llegadas']){const b=n('button',comando,'btn secundario');b.type='button';b.addEventListener('click',async()=>{b.disabled=true;try{$('respuesta-bot').textContent=(await api({accion:'consulta',texto:comando})).respuesta;}catch(e){$('estado-bot').textContent=e.message;}finally{b.disabled=false;}});$('consultas-bot').append(b);}
$('actualizar-bot').addEventListener('click',async()=>{if(enviando)return;invalidar();try{await cargar();}catch(e){$('estado-bot').textContent=e.message;}});
$('buscar-bot').addEventListener('input',()=>datos&&dibujar());
$('seleccionar-bot').addEventListener('click',()=>{if(enviando||!datos)return;seleccion=new Set(datos.grupos.filter(g=>g.puedeEnviar).map(g=>g.id));invalidar();dibujar();});
$('revisar-bot').addEventListener('click',async()=>{if(enviando)return;try{previa=await api({accion:'previsualizar',ids:[...seleccion]});$('mensajes-bot').replaceChildren();for(const g of previa.grupos)$('mensajes-bot').append(n('h3',g.nombre+' · +'+g.telefono),n('p',g.mensaje,'mensaje-bot'));$('previa-bot').hidden=false;$('consentimiento-bot').checked=false;$('enviar-bot').disabled=true;$('resultado-bot').textContent=datos.conexion.listo?'Revisa los destinatarios y confirma su autorización para recibir el pase.':'Vista previa lista. Falta completar la conexión con WhatsApp para enviar.';$('previa-bot').scrollIntoView({behavior:'smooth'});}catch(e){$('estado-bot').textContent=e.message;}});
$('consentimiento-bot').addEventListener('change',()=>{$('enviar-bot').disabled=enviando||!datos?.conexion.listo||!previa||!$('consentimiento-bot').checked;});
$('enviar-bot').addEventListener('click',async()=>{
  if(!previa||enviando||!$('consentimiento-bot').checked||!datos.conexion.listo)return;
  if(!confirm('¿Enviar ahora '+previa.total+' pases por WhatsApp? El servicio de WhatsApp puede cobrar estos mensajes.'))return;
  enviando=true;detener=false;const lote={ids:previa.grupos.map(g=>g.id),huella:previa.huella};$('enviar-bot').disabled=true;$('detener-bot').hidden=false;dibujar();
  let procesados=0;try{let restantes=lote.ids.length;do{const r=await api({accion:'enviar',...lote,consentimiento:true});procesados+=r.procesados.length;restantes=r.restantes;$('resultado-bot').textContent=procesados+' solicitudes procesadas. '+restantes+' pendientes.';}while(restantes&&!detener);$('resultado-bot').textContent+=' Actualiza la lista para ver entregas y errores.';}catch(e){$('resultado-bot').textContent=e.message+' Actualiza la lista antes de volver a enviar.';}finally{enviando=false;$('detener-bot').hidden=true;previa=null;await cargar().catch(()=>{});}
});
$('detener-bot').addEventListener('click',()=>{detener=true;$('resultado-bot').textContent='Se detendrá al terminar los envíos que ya están en proceso.';});
$('salir-bot').addEventListener('click',()=>{if(enviando){detener=true;$('estado-bot').textContent='Detén el envío antes de cerrar sesión.';return;}salir();});
$('pausar-automatico-bot').addEventListener('click',async()=>{
  if(!confirm('¿Detener el lote automático? Los mensajes que WhatsApp ya aceptó no se pueden retirar.'))return;
  try{await api({accion:'cancelar_automatico'});await cargar();}catch(e){$('estado-bot').textContent=e.message;}
});
