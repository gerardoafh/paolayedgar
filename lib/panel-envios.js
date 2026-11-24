export function iniciarPanelEnvios({raiz,obtenerClave}) {
  const n=(tag,text='',clase='')=>{const el=document.createElement(tag);el.textContent=text;el.className=clase;return el;};
  const ayuda=n('p','Se prepara un pase por grupo con las mesas guardadas. Revisa el contacto antes de abrir WhatsApp; cada mensaje se envía desde WhatsApp.');
  const estado=n('p');estado.setAttribute('role','status');
  const buscar=n('input');buscar.type='search';buscar.placeholder='Buscar líder o acompañante';buscar.setAttribute('aria-label','Buscar grupo para envío');
  const filtro=n('select');filtro.setAttribute('aria-label','Filtrar cola de envío');
  for(const [v,t] of [['todos','Todos'],['listos','Listos para compartir'],['revision','Necesitan revisión']]){
    const o=n('option',t);o.value=v;filtro.append(o);
  }
  const archivo=n('input');archivo.type='file';archivo.accept='.xlsx';archivo.id='archivo-envios';
  const label=n('label','Actualizar contactos desde el planeador Excel');label.htmlFor=archivo.id;
  const actualizar=n('button','Actualizar lista','btn secundario');actualizar.type='button';
  const exportar=n('button','Descargar base de envíos CSV','btn secundario');exportar.type='button';exportar.disabled=true;
  const importar=n('button','Importar contactos del archivo','btn secundario');importar.type='button';
  const lista=n('div');
  raiz.append(ayuda,estado,buscar,filtro,actualizar,exportar,label,archivo,importar,lista);
  let datos=null,ocupado=false;
  const normal=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  async function consultar(body) {
    if(ocupado)return;
    ocupado=true;estado.textContent='Preparando la base de envíos…';
    for(const b of [actualizar,importar,exportar])b.disabled=true;
    try {
      const response=await fetch('/api/envios',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+obtenerClave()},body:JSON.stringify(body),signal:AbortSignal.timeout(40000)});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error||'No pudimos consultar los envíos.');
      datos=result;dibujar();
      estado.textContent=result.resumen.registros+' contactos importados · '+result.resumen.listos+' grupos listos · '+result.resumen.revision+' por revisar.';
    }catch(error){estado.textContent=error.name==='TimeoutError'?'La consulta tardó demasiado. Actualiza la lista.':error.message;}
    finally{ocupado=false;actualizar.disabled=importar.disabled=false;exportar.disabled=!datos;}
  }
  function dibujar(){
    lista.replaceChildren();
    const q=normal(buscar.value);
    const cola=datos.cola.filter(p=>(!q||normal(p.integrantes.join(' ')).includes(q))&&
      (filtro.value==='todos'||filtro.value==='listos'&&p.listo||filtro.value==='revision'&&!p.listo));
    for(const p of cola.slice(0,25)){
      const card=n('article','','familia-pases');
      card.append(n('h2',p.principal+' · '+p.cantidad+' personas'),n('p',p.integrantes.join(' · ')),n('p',p.mesas),n('p',p.motivo));
      if(p.contacto)card.append(n('p','Contacto: '+p.contacto+' · '+(p.telefono||'Teléfono por corregir')));
      if(p.listo){
        const a=n('a','Abrir mensaje en WhatsApp','btn');a.href=p.whatsapp;a.target='_blank';a.rel='noopener noreferrer';card.append(a);
        const pase=n('a','Ver pase del grupo','btn secundario');pase.href=p.url;pase.target='_blank';pase.rel='noopener noreferrer';card.append(pase);
      }
      const detalles=n('details'),resumen=n('summary','Revisar o cambiar contacto destinatario');
      const select=n('select');select.setAttribute('aria-label','Contacto destinatario de '+p.principal);
      const vacio=n('option','Selecciona un contacto del Excel');vacio.value='';select.append(vacio);
      for(const c of datos.directorio){const o=n('option',c.nombre+' · '+(c.telefono||'Sin teléfono válido'));o.value=c.fuenteId;o.selected=c.fuenteId===p.fuenteId;select.append(o);}
      const guardar=n('button','Vincular contacto a este grupo','btn secundario');guardar.type='button';
      guardar.addEventListener('click',()=>{
        if(!select.value||ocupado)return;
        if(confirm('¿Usar este contacto como destinatario del pase de '+p.principal+'?'))consultar({accion:'vincular',id:p.id,fuenteId:select.value});
      });
      detalles.append(resumen,select,guardar);card.append(detalles);lista.append(card);
    }
    if(!cola.length)lista.append(n('p','No hay grupos con ese filtro.'));
    if(cola.length>25)lista.append(n('p','Se muestran 25 de '+cola.length+' grupos. Usa la búsqueda para encontrar otro grupo. El CSV incluye la lista completa.'));
  }
  actualizar.addEventListener('click',()=>consultar({accion:'listar'}));
  importar.addEventListener('click',async()=>{
    const file=archivo.files?.[0];if(!file||ocupado)return;
    if(file.size>4000000){estado.textContent='El archivo es demasiado grande.';return;}
    if(!confirm('¿Importar los contactos de este planeador? Esto actualiza el directorio de envíos y conserva las confirmaciones y mesas.'))return;
    const base64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=reject;r.readAsDataURL(file);});
    consultar({accion:'importar',archivo:base64});
  });
  buscar.addEventListener('input',()=>datos&&dibujar());filtro.addEventListener('change',()=>datos&&dibujar());
  exportar.addEventListener('click',()=>{
    if(!datos)return;
    const celda=v=>{let text=String(v??'');if(/^[=+@-]/.test(text))text="'"+text;return '"'+text.replace(/"/g,'""')+'"';};
    const filas=[['Principal','Acompañantes','Personas','Mesas','Contacto','WhatsApp','Estado','Pase del grupo','Abrir mensaje']];
    for(const p of datos.cola)filas.push([p.principal,p.integrantes.slice(1).join(' · '),p.cantidad,p.mesas,p.contacto,p.telefono,p.motivo,p.url,p.whatsapp]);
    const url=URL.createObjectURL(new Blob(['\uFEFF'+filas.map(r=>r.map(celda).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    const a=n('a');a.href=url;a.download='base-envios-pases-paola-edgar.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
  });
  return {cargar:()=>consultar({accion:'listar'}),limpiar(){datos=null;buscar.value='';lista.replaceChildren();estado.textContent='';archivo.value='';exportar.disabled=true;}};
}
