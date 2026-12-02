# NEXUS ARENA

Aplicación de torneos y scrims con Node.js, Express, MongoDB y HTML, CSS y JavaScript.

## MongoDB Atlas

1. Crea un proyecto y un clúster en Atlas.
2. En **Database Access**, crea un usuario de base de datos con permiso de lectura y escritura sobre `nexus_arena`.
3. En **Network Access**, permite tu IP pública para las pruebas locales.
4. En el clúster, ve a **Connect → Drivers → Node.js** y copia la cadena de conexión. Sustituye `<db_password>` por la contraseña del usuario de base de datos. Si contiene caracteres reservados, codifícalos en la URI.
5. Arranca la aplicación. El servidor crea las colecciones, los índices, tres categorías y los eventos de ejemplo en el primer arranque. La conexión debe apuntar a un clúster MongoDB que admita transacciones, como Atlas.

## Ejecutar en Windows

En la terminal PowerShell de VS Code, desde la carpeta que tiene `package.json`:

```powershell
npm.cmd ci
$env:MONGODB_URI = Read-Host "Pega la URI completa de Atlas"
$env:ADMIN_EMAIL = "organizador@example.com"
$env:ADMIN_PASSWORD = Read-Host "Escribe una contraseña de prueba de al menos 8 caracteres"
npm.cmd start
```

Abre http://localhost:3000 cuando aparezca **Nexus Arena · servidor listo**. El organizador se crea al primer arranque con esas variables. Si ya existe, conserva su contraseña. Las cuentas creadas desde la página son capitanes.

Para la demostración, crea un evento 1v1 como organizador. En incógnito crea una cuenta de capitán y un equipo del mismo juego. El capitán ya figura como titular. En el detalle del evento, revisa la alineación y envía la solicitud. En la sesión del organizador, abre **Inscripciones** y acepta la solicitud. El cupo se actualiza en el evento.

## GitHub y Render

1. Crea el repositorio de GitHub y sube el código sin credenciales. Usa mensajes descriptivos para los commits.
2. Crea un Web Service de Render desde ese repositorio. Usa `npm ci` en Build Command y `npm start` en Start Command. También puedes usar el Blueprint incluido.
3. En las variables del servicio, agrega `MONGODB_URI`, `MONGODB_DB` (opcional, valor predeterminado `nexus_arena`), `JWT_SECRET` (una cadena aleatoria larga), `ADMIN_EMAIL` y `ADMIN_PASSWORD`. Copia las IP de salida de Render a la lista de acceso de Atlas.
4. Abre la URL pública, comprueba que `/api/health` responde y repite la prueba del evento.
5. Agrega las ligas de GitHub y Render al reporte y actualiza la descripción de la base de datos a MongoDB.

## Colecciones

`users`, `categories`, `teams`, `members`, `events` y `registrations`. La colección auxiliar `settings` guarda contadores y controla la inicialización. Los cambios de cupo y las validaciones de inscripción se ejecutan en transacciones.
