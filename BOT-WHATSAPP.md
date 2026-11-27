# Conectar el bot de Paola y Edgar

## Conexión directa con Meta (opción actual)

El panel `/bot` también admite Meta Cloud API sin Twilio. Seleccionar `proveedor: "meta"` al guardar los números mediante `/api/bot`, acción `configurar`. Se conserva la misma base de datos de invitados y pases. El simulador del panel funciona aunque la cuenta de Meta esté pendiente; tener el código desplegado no significa que el número esté activado.

1. Entrar a https://developers.facebook.com/apps/ con Facebook y crear una app con el caso de uso **Connect with customers through WhatsApp**. Asociar el portfolio empresarial y la cuenta de WhatsApp Business de la boda. Completar los pasos de registro y verificación que solicite Meta.
2. Añadir y verificar el número del chip para WhatsApp Business Platform. Conservar el **Phone Number ID** y el **WhatsApp Business Account ID**; son identificadores técnicos distintos al número telefónico. El número de pruebas de Meta no es el número real del bot.
3. Guardar en Vercel Production: `META_WHATSAPP_TOKEN` (token de usuario del sistema con acceso autorizado a esa cuenta y permisos de mensajería), `META_APP_SECRET`, `META_VERIFY_TOKEN` (secreto aleatorio para verificar el webhook), `META_PHONE_NUMBER_ID`, `META_WABA_ID`, `META_TEMPLATE_NAME` y `META_TEMPLATE_LANGUAGE` (idioma exacto de la plantilla, predeterminado `es_MX`). Nunca guardar tokens en Git ni en el chat. `META_API_VERSION` es opcional; el código usa `v27.0`. Volver a desplegar después de guardar las variables.
4. Configurar el webhook **https://paola-edgar.vercel.app/api/whatsapp-meta** y usar como Verify token el mismo valor secreto de `META_VERIFY_TOKEN`. Suscribirse al campo `messages`. Este endpoint responde al desafío GET y valida HMAC-SHA256 sobre el cuerpo original de cada evento POST. Solo procesa eventos del WABA ID y Phone Number ID configurados.
5. Crear y aprobar una plantilla de texto con cuatro parámetros posicionales de cuerpo: nombre principal, cantidad de personas, mesas y enlace completo del pase. Usar el texto previsto de la sección siguiente, guardar su nombre e idioma exactos y comprobar que esté aprobada. Puede requerirse configurar pago, permisos y requisitos de cuenta antes de enviar a invitados reales.
6. Probar primero desde la novia con `RESUMEN` y desde un teléfono vinculado con `MI PASE`. Después revisar un lote en el panel. Los envíos siguen requiriendo la autorización de destinatarios y la confirmación final.

Meta envía notificaciones de entrega y lectura a ese mismo webhook. El bot responde a mensajes de texto entrantes mediante la API dentro de la conversación iniciada por el usuario. No interpreta nombres de perfil ni identificadores sin número como autorización para consultar reportes o pases. Si un webhook se repite, la respuesta no vuelve a enviarse; los resultados inciertos requieren revisión. Las bajas se comparten entre ambos proveedores.

Documentación oficial: https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started · https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview · https://developers.facebook.com/docs/graph-api/webhooks/getting-started/

El panel privado está en `https://paola-edgar.vercel.app/bot` y usa la clave de recepción existente. Permite probar consultas con datos reales y revisar los pases antes del envío. El bot no envía mensajes al desplegarlo.

## Configuración pendiente en Twilio

1. Crear una cuenta en https://www.twilio.com/try-twilio y registrar el número del chip como WhatsApp Sender mediante Self Sign-up. Hay que poder recibir el código de verificación por SMS o llamada. La cuenta, el remitente y sus límites deben estar habilitados para los destinatarios reales; el Sandbox solo funciona con los teléfonos que se unieron a él.
2. Crear una plantilla en español, solicitar su aprobación para WhatsApp y conservar su Content SID (`HX…`). Texto previsto, con variables del 1 al 4:

   ```text
   ¡Hola, {{1}}! Tu pase para la boda de Paola y Edgar es para {{2}} personas.
   {{3}}
   Descarga tu pase y presenta su QR en recepción:
   {{4}}
   Para dejar de recibir mensajes, escribe BAJA.
   ```

   Variables: nombre principal, número de integrantes, mesas actuales y enlace completo del pase de grupo. Configurar el contenido como texto con cuatro variables en el cuerpo; no como botón de URL con un esquema diferente. Twilio/Meta decide la categoría y aprobación de la plantilla. No se garantiza aprobación inmediata.
3. Guardar exclusivamente como secretos de servidor en Vercel (Production): `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` y `TWILIO_CONTENT_SID`. No pegarlos en el chat, en el navegador del invitado ni en Git. Volver a desplegar después de configurarlos.
4. En el WhatsApp Sender, establecer el webhook de mensajes entrantes en `https://paola-edgar.vercel.app/api/whatsapp`, método POST. Usar exactamente esa URL, sin barra final ni parámetros. Los estados de los envíos usan la misma URL mediante `StatusCallback`.
5. Número del bot y número autorizado de la novia se guardan en la tabla privada `bot_whatsapp_config` a través del panel autenticado (`POST /api/bot`, acción `configurar`, campos `numero` y `novia`). Opcionalmente se pueden definir `WHATSAPP_BOT_NUMERO` y `WHATSAPP_ADMIN_NUMEROS` en Vercel; esas variables tienen prioridad sobre la base de datos. Nunca se devuelven las credenciales al cliente.
6. Probar primero desde el número de la novia con `RESUMEN`. Desde un teléfono de invitado registrado, probar `MI PASE` y comprobar que solo muestra su grupo. Revisar una prueba de entrega antes de seleccionar un lote real.

## Envíos y consultas

- El panel muestra los destinatarios disponibles y permite revisar un lote. Solo se envía al pulsar el botón final, confirmar los destinatarios y su autorización para recibir el pase. Los mensajes pueden generar cargos en Twilio/Meta. Tener un teléfono en el Excel no prueba autorización para mensajería.
- El envío manual procesa bloques de tres mensajes mientras el panel esté abierto. Se puede detener después del bloque en curso.
- El envío automático usa Vercel Schedules y `/api/bot-programado` con un `CRON_SECRET` exclusivo de servidor. La cadencia del plan Hobby es de 15 minutos, con la variación de ejecución que permite el proveedor. Verificar en el despliegue que el programador está activo antes de armar un lote. No se activa solamente por desplegar código.
- Para armar un lote autenticarse como personal en `/api/bot`, obtener `previsualizar` con los IDs seleccionados y enviar `armar_automatico` con esos mismos IDs, su huella y `consentimiento: true`. Guarda únicamente esos grupos y la versión revisada de cada pase. No incorpora futuras confirmaciones. `cancelar_automatico` detiene envíos futuros; no retira mensajes ya aceptados. El panel muestra progreso, entregas, omisiones y errores.
- El trabajo espera la aprobación de la plantilla, reclama una ejecución a la vez, guarda el avance y usa las mismas reclamaciones únicas que el envío manual. Una baja posterior se omite. Si cambian teléfonos, pases, integrantes o mesas, o si un envío falla o queda incierto, se detiene para revisión. Al quedar procesados todos los grupos, deja de consultar Meta y no vuelve a enviar; los ciclos posteriores son inactivos. «Procesado» no equivale a «entregado»: la entrega depende de los estados de WhatsApp.
- Una clave única impide duplicar el mismo pase, teléfono y acomodo en un reintento. Si falla la red y no sabemos si Twilio aceptó el mensaje, queda en `verificar` y no se reenvía automáticamente. Revisar Twilio antes de resolverlo. Cambiar la mesa genera una versión distinta del mensaje y exige revisar otro lote.
- Aceptado, enviado, entregado y leído son estados diferentes. Las actualizaciones verificadas del proveedor permiten conocer la entrega. La lectura depende de los eventos que WhatsApp emita.
- `RESUMEN`, `CONFIRMADOS`, `PENDIENTES`, `MESAS` y `LLEGADAS` son privados para los números autorizados. Son consultas deterministas a la base de datos; no se requiere un servicio de IA.
- Los invitados pueden escribir `MI PASE`, `MI MESA` o `HOLA`. Solo se muestran los grupos vinculados a su teléfono. Si un teléfono es compartido por varios grupos, se devuelven esos pases vinculados.
- `BAJA` o `STOP` bloquean futuros envíos a ese teléfono. No hay una alta automática ni se interpreta un saludo como consentimiento.

## Seguridad y pruebas

Las llamadas entrantes requieren la firma `X-Twilio-Signature` válida, el Account SID esperado y el número destinatario del bot. El cuerpo original se lee como formulario con límite de tamaño. No se confía en Host ni en un número de administrador que envíe el navegador. Los reportes completos solo están disponibles tras autenticar el panel o desde el número autorizado y un webhook firmado. Los pases conservan sus QR.

`npm test` verifica firmas, aislamiento entre invitados, autorización de reportes, bajas, plantillas e identificadores de envío. Las pruebas usan un transporte simulado y no envían WhatsApp reales.

Referencias: https://www.twilio.com/docs/whatsapp/self-sign-up · https://www.twilio.com/docs/usage/webhooks/webhooks-security · https://www.twilio.com/docs/messaging/api/message-resource · https://www.twilio.com/docs/whatsapp/tutorial/send-whatsapp-notification-messages-templates
