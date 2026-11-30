# 🛡️ Plataforma de Reporte de Bullying (SinBullying)

**SinBullying** es una plataforma web de código abierto para que centros educativos gestionen incidencias de acoso escolar. Facilita la comunicación entre estudiantes y orientación y requiere configurar correctamente los controles de privacidad y seguridad descritos abajo.

![Licencia MIT](https://img.shields.io/badge/Licencia-MIT-green)
![Estado](https://img.shields.io/badge/Estado-Producción-blue)
![Tech](https://img.shields.io/badge/Tech-React_Node_Postgres-indigo)

**Licencia:** [MIT](LICENSE). Se permite reutilizar, adaptar y desplegar el código respetando el aviso de derechos de autor de la licencia.

---

## 🌟 Funcionalidades Implementadas

### 👤 Rol: Estudiante
*   **Reporte de Casos**: Formulario intuitivo para describir incidentes, ubicación y fecha.
*   **Evidencias Multimedia**: Subida de imágenes (con compresión automática) y documentos PDF (hasta 3 archivos).
*   **Verificación de Seguridad (OTP)**: Sistema de doble factor mediante correo electrónico para validar la identidad del reportante antes de enviar el caso.
*   **Gestión de Historial**: Visualización de todos los reportes realizados y su estado actual (Pendiente, En Revisión, Resuelto).
*   **Edición y Trazabilidad**: Posibilidad de editar los detalles de un caso ya creado. El sistema guarda un registro (log) de qué cambió y cuándo.
*   **Notas Privadas**: Espacio para añadir notas o ampliaciones al caso visibles para los técnicos.
*   **Gestión de Perfil**: Edición de datos personales (Nombre, Teléfono) y cambio de contraseña.

### 🛠️ Rol: Técnico / Orientador
*   **Dashboard de Gestión**: Vista de los casos asignados al orientador.
*   **Asignación supervisada**: El administrador asigna cada caso para evitar una bolsa común entre centros.
*   **Bitácora de Acciones**: Editor de texto enriquecido para registrar intervenciones (llamadas a padres, reuniones, medidas disciplinarias).
*   **Comunicación Rápida**: Enlaces directos a WhatsApp para contactar con el estudiante si ha proporcionado teléfono.
*   **Auditoría Completa**: Visualización del historial de cambios (Audit Logs) para ver quién modificó el caso y qué datos cambiaron.

### 👑 Rol: Administrador
*   **Visión Global**: Estadísticas en tiempo real (Casos totales, pendientes, resueltos).
*   **Gestión de Usuarios**: Altas, bajas y edición de Técnicos/Orientadores.
*   **Supervisión de Casos**: Capacidad de editar cualquier dato de cualquier caso, reasignar técnicos o cambiar estados.
*   **Notificaciones**: Recepción de correos electrónicos automáticos cuando se crea un nuevo caso.

### 🔒 Seguridad y Privacidad
*   **RGPD**: Banner de Cookies y Política de Privacidad integrada con check de aceptación obligatorio.
*   **Autenticación**: Login seguro y recuperación de contraseña vía email con tokens de un solo uso.
*   **Audit Logs (Trazabilidad)**: Sistema inmutable que registra cambios críticos en la base de datos (quién cambió qué, valor anterior y nuevo).

---

## 🚀 Guía de Despliegue Paso a Paso

Esta aplicación está diseñada para desplegarse gratuitamente en **Vercel** usando sus servicios de base de datos.

### Paso 1: Configuración de Email (Brevo)
Para enviar códigos de verificación (OTP) y notificaciones, necesitas un servicio SMTP. Usaremos Brevo (gratis 300 emails/día).

1.  Regístrate en [Brevo.com](https://www.brevo.com).
2.  Verifica tu cuenta y tu email.
3.  Ve a **Nombre > SMTP & API > Claves SMTP**.
4.  Genera una nueva clave SMTP.
    *   Copia el **Usuario** (ej: `tu_correo@smtp-brevo.com`).
    *   Copia la **Contraseña** (ej: `xsmtp-jw8...`).
5.  En **Senders & IP**, asegúrate de tener un email verificado (será el `SENDER_EMAIL`).

### Paso 2: Código Fuente (GitHub)
1.  Crea un repositorio en tu cuenta de GitHub.
2.  Sube todos los archivos de este proyecto al repositorio.

### Paso 3: Despliegue en Vercel
1.  Crea una cuenta en [Vercel.com](https://vercel.com).
2.  Haz clic en **"Add New..." > "Project"**.
3.  Importa tu repositorio de GitHub.
4.  En la configuración del proyecto ("Configure Project"), despliega la sección **Environment Variables** y añade las siguientes:

| Variable | Descripción | Valor Ejemplo |
|----------|-------------|---------------|
| `BREVO_USER` | Usuario SMTP de Brevo | `tu_user@smtp-brevo.com` |
| `BREVO_API_KEY` | Clave SMTP generada | `xsmtp-....` |
| `ADMIN_EMAIL` | Email para el login Admin | `director@escuela.com` |
| `ADMIN_PASSWORD` | Contraseña del Admin | Contraseña aleatoria y larga |
| `SENDER_EMAIL` | Email verificado en Brevo (remitente) | `no-reply@escuela.com` |
| `APP_ORIGIN` | URL HTTPS del centro para recuperación de contraseñas | `https://tu-centro.example` |
| `PRIVATE_BLOB_READ_WRITE_TOKEN` | Credencial de una tienda Blob **privada** | Secreto de Vercel |

5.  Haz clic en **Deploy**.

### Paso 4: Base de Datos y Almacenamiento
Una vez desplegado el proyecto (puede dar error la primera vez por falta de DB), ve al panel de control de tu proyecto en Vercel:

1.  Ve a la pestaña **Storage**.
2.  Haz clic en **Connect Store** y selecciona **Postgres**.
    *   Dale un nombre y selecciona la región más cercana.
    *   Vercel añadirá automáticamente las variables de entorno de la base de datos (`POSTGRES_URL`, etc.).
3.  Crea un almacén **Blob privado** para las evidencias.
    *   Configura su credencial en `PRIVATE_BLOB_READ_WRITE_TOKEN`.
    *   Conserva por separado el token público anterior hasta finalizar la migración de evidencias.
4.  Ve a la pestaña **Deployments**, busca el último deployment y haz clic en **Redeploy** (para que coja las nuevas variables de la DB).

### Paso 5: Inicialización
Una vez que el proyecto esté activo (verde):

1.  Accede como administrador con `ADMIN_EMAIL` y `ADMIN_PASSWORD`.
2.  En la consola de ese navegador ejecuta `fetch('/api/setup', {method:'POST'}).then(r => r.json()).then(console.log)`.
3.  Se actualizarán también las tablas de sesiones y evidencias.

### Seguridad para centros educativos

- Se exige iniciar sesión de nuevo: las sesiones usan cookies HttpOnly y se validan en el servidor.
- Los estudiantes sólo consultan sus reportes. Los orientadores sólo acceden a casos asignados por el administrador; la bolsa común queda desactivada.
- Los nuevos adjuntos se guardan en Blob privado y se sirven mediante `/api/evidence` con comprobación de permisos.
- **Los enlaces antiguos de Blob público siguen siendo públicos.** Se deben migrar los archivos existentes y retirar las copias públicas tras verificar la migración y realizar una copia de seguridad.
- Con acceso de lectura a la base de datos, `npm run audit:evidence` informa de cuántas evidencias públicas hay, sin mostrar nombres ni identificadores.
- Con un respaldo verificado y tras preparar el nuevo almacén privado, se puede ejecutar `npm run migrate:evidence -- --audit`, después `CONFIRM_VERIFIED_BACKUP=YES npm run migrate:evidence -- --migrate`. La herramienta copia cada adjunto y comprueba su SHA-256 antes de actualizar las referencias; **no elimina los objetos públicos** en esta fase.
- Sólo después de comprobar las evidencias desde la aplicación y conservar el respaldo, configure `LEGACY_PUBLIC_BLOB_READ_WRITE_TOKEN` y ejecute deliberadamente `CONFIRM_VERIFIED_BACKUP=YES npm run migrate:evidence -- --delete-public`. Este último paso **elimina las copias públicas**; no lo ejecutes sin revisión independiente ni durante horario escolar.
- Ejecuta la migración desde un entorno de mantenimiento con credenciales de base de datos y permisos para ambos almacenes. No se realiza automáticamente al desplegar.
- Requiere Node.js 22.12 o superior para compilar la versión actual de Vite.
- Si los centros comparten una misma base de datos, es necesaria una revisión adicional de separación por centro; el administrador ve todos los casos de la instalación.
- El centro debe validar las medidas de seguridad y protección de datos para menores; el repositorio no constituye una certificación RGPD.

¡Listo! Ya puedes acceder a la aplicación.

---

## 📝 Uso Inicial

1.  Entra como **Administrador** usando el `ADMIN_EMAIL` y `ADMIN_PASSWORD` que configuraste.
2.  Ve a la pestaña "Equipo Técnico" y crea cuentas para tus orientadores/psicólogos.
3.  Comparte la URL con los estudiantes para que puedan registrarse o reportar casos.

---
---

# 🇺🇸 English Version

# 🛡️ Bullying Reporting Platform (SinBullying)

**SinBullying** is an open-source school bullying reporting platform. Its privacy and security controls must be configured as described below.

![MIT License](https://img.shields.io/badge/License-MIT-green)
![Status](https://img.shields.io/badge/Status-Production-blue)
![Tech](https://img.shields.io/badge/Tech-React_Node_Postgres-indigo)

**License:** [MIT](LICENSE). You may reuse, adapt and deploy the source code subject to the copyright notice in the license.

---

## 🌟 Implemented Features

### 👤 Role: Student
*   **Case Reporting**: Intuitive form to describe incidents, location, and date.
*   **Multimedia Evidence**: Upload images (with automatic compression) and PDF documents (up to 3 files).
*   **Security Verification (OTP)**: Two-factor authentication system via email to validate the reporter's identity before submitting the case.
*   **History Management**: View all submitted reports and their current status (Pending, In Review, Resolved).
*   **Editing & Traceability**: Ability to edit details of an existing case. The system keeps a log of what changed and when.
*   **Private Notes**: Space to add notes or further details to the case, visible to technicians.
*   **Profile Management**: Edit personal data (Name, Phone) and change password.

### 🛠️ Role: Technician / Counselor
*   **Management Dashboard**: View cases assigned to the counselor.
*   **Supervised assignment**: Administrators assign cases; there is no cross-school shared pool.
*   **Action Log**: Rich text editor to record interventions (calls to parents, meetings, disciplinary measures).
*   **Rapid Communication**: Direct links to WhatsApp to contact the student if a phone number was provided.
*   **Full Audit**: View change history (Audit Logs) to see who modified the case and what data changed.

### 👑 Role: Administrator
*   **Global Vision**: Real-time statistics (Total cases, pending, resolved).
*   **User Management**: Create, delete, and edit Technicians/Counselors.
*   **Case Supervision**: Ability to edit any data of any case, reassign technicians, or change statuses.
*   **Notifications**: Automatic email reception when a new case is created.

### 🔒 Security and Privacy
*   **GDPR**: Integrated Cookie Banner and Privacy Policy with mandatory acceptance check.
*   **Authentication**: Secure login and password recovery via email with one-time tokens.
*   **Audit Logs (Traceability)**: Immutable system that records critical database changes (who changed what, old value, and new value).

---

## 🚀 Deployment Guide (Step-by-Step)

This application is designed to be deployed for free on **Vercel** using their database services.

### Step 1: Email Configuration (Brevo)
To send verification codes (OTP) and notifications, you need an SMTP service. We will use Brevo (free 300 emails/day).

1.  Register at [Brevo.com](https://www.brevo.com).
2.  Verify your account and email.
3.  Go to **Name > SMTP & API > SMTP Keys**.
4.  Generate a new SMTP Key.
    *   Copy the **User** (e.g., `your_email@smtp-brevo.com`).
    *   Copy the **Password** (e.g., `xsmtp-jw8...`).
5.  In **Senders & IP**, ensure you have a verified email (this will be the `SENDER_EMAIL`).

### Step 2: Source Code (GitHub)
1.  Create a repository in your GitHub account.
2.  Upload all files from this project to the repository.

### Step 3: Deploy on Vercel
1.  Create an account at [Vercel.com](https://vercel.com).
2.  Click **"Add New..." > "Project"**.
3.  Import your GitHub repository.
4.  In the project configuration ("Configure Project"), expand the **Environment Variables** section and add the following:

| Variable | Description | Example Value |
|----------|-------------|---------------|
| `BREVO_USER` | Brevo SMTP User | `your_user@smtp-brevo.com` |
| `BREVO_API_KEY` | Generated SMTP Key | `xsmtp-....` |
| `ADMIN_EMAIL` | Email for Admin login | `director@school.com` |
| `ADMIN_PASSWORD` | Admin Password | Long, random password |
| `SENDER_EMAIL` | Verified email in Brevo (sender) | `no-reply@school.com` |
| `APP_ORIGIN` | HTTPS origin for password reset links | `https://your-school.example` |
| `PRIVATE_BLOB_READ_WRITE_TOKEN` | Credential for a **private** Blob store | Vercel secret |

5.  Click **Deploy**.

### Step 4: Database and Storage
Once the project is deployed (it might fail the first time due to missing DB), go to your Vercel project dashboard:

1.  Go to the **Storage** tab.
2.  Click **Connect Store** and select **Postgres**.
    *   Give it a name and select the nearest region.
    *   Vercel will automatically add the database environment variables (`POSTGRES_URL`, etc.).
3.  Create a **private** Blob store for evidence uploads.
    *   Configure its credential as `PRIVATE_BLOB_READ_WRITE_TOKEN`.
    *   Keep the previous public-store credential until existing evidence has been migrated.
4.  Go to the **Deployments** tab, find the latest deployment, and click **Redeploy** (to pick up the new DB variables).

### Step 5: Initialization
Once the project is active (green):

1.  Sign in as the administrator.
2.  Run `fetch('/api/setup', {method:'POST'}).then(r => r.json()).then(console.log)` in that browser's console.
3.  The session and evidence tables will also be initialized.

### Security notes

- Users must sign in again. Server-side sessions use HttpOnly cookies.
- Students see only their cases, while staff see only cases assigned by the administrator; the shared case pool is disabled.
- New evidence is stored in private Blob storage, delivered via authenticated `/api/evidence` requests.
- **Old public Blob URLs remain public** until evidence is migrated and the old objects are removed after verification and backup.
- `npm run audit:evidence` counts legacy public evidence without printing any sensitive file or case details.
- Following a verified backup and creation of the private store, run `npm run migrate:evidence -- --audit`, then `CONFIRM_VERIFIED_BACKUP=YES npm run migrate:evidence -- --migrate`. Each copied file is verified with SHA-256; public files are not deleted during this phase.
- Only after reviewing the migrated evidence from the application and verifying backups, supply `LEGACY_PUBLIC_BLOB_READ_WRITE_TOKEN` and intentionally run `CONFIRM_VERIFIED_BACKUP=YES npm run migrate:evidence -- --delete-public` to remove old public objects. The deletion is irreversible without a backup.
- Migration is a separate maintenance operation and is never performed automatically on deployment. Node.js 22.12+ is required for the current Vite build.
- Shared databases require an additional school-isolation review. An administrator sees all cases in an installation.
- Schools must independently assess security and child data protection requirements.

All set! You can now access the application.

---

## 📝 Initial Usage

1.  Log in as **Administrator** using the `ADMIN_EMAIL` and `ADMIN_PASSWORD` you configured.
2.  Go to the "Technical Team" tab and create accounts for your counselors/psychologists.
3.  Share the URL with students so they can register or report cases.
