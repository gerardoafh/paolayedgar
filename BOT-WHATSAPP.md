# Conectar el bot de Paola y Edgar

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
- El navegador procesa bloques de tres mensajes mientras el panel esté abierto. Se puede detener después del bloque en curso. No es un trabajo en segundo plano ni un cron; al cerrar la página se detiene el procesamiento futuro.
- Una clave única impide duplicar el mismo pase, teléfono y acomodo en un reintento. Si falla la red y no sabemos si Twilio aceptó el mensaje, queda en `verificar` y no se reenvía automáticamente. Revisar Twilio antes de resolverlo. Cambiar la mesa genera una versión distinta del mensaje y exige revisar otro lote.
- Aceptado, enviado, entregado y leído son estados diferentes. Las actualizaciones verificadas del proveedor permiten conocer la entrega. La lectura depende de los eventos que WhatsApp emita.
- `RESUMEN`, `CONFIRMADOS`, `PENDIENTES`, `MESAS` y `LLEGADAS` son privados para los números autorizados. Son consultas deterministas a la base de datos; no se requiere un servicio de IA.
- Los invitados pueden escribir `MI PASE`, `MI MESA` o `HOLA`. Solo se muestran los grupos vinculados a su teléfono. Si un teléfono es compartido por varios grupos, se devuelven esos pases vinculados.
- `BAJA` o `STOP` bloquean futuros envíos a ese teléfono. No hay una alta automática ni se interpreta un saludo como consentimiento.

## Seguridad y pruebas

Las llamadas entrantes requieren la firma `X-Twilio-Signature` válida, el Account SID esperado y el número destinatario del bot. El cuerpo original se lee como formulario con límite de tamaño. No se confía en Host ni en un número de administrador que envíe el navegador. Los reportes completos solo están disponibles tras autenticar el panel o desde el número autorizado y un webhook firmado. Los pases conservan sus QR.

`npm test` verifica firmas, aislamiento entre invitados, autorización de reportes, bajas, plantillas e identificadores de envío. Las pruebas usan un transporte simulado y no envían WhatsApp reales.

Referencias: https://www.twilio.com/docs/whatsapp/self-sign-up · https://www.twilio.com/docs/usage/webhooks/webhooks-security · https://www.twilio.com/docs/messaging/api/message-resource · https://www.twilio.com/docs/whatsapp/tutorial/send-whatsapp-notification-messages-templates
