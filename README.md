# recetas-api

Backend del sistema de administracion de recetas, planificacion semanal de
comidas y recordatorios de preparacion anticipada, con sincronizacion a Google
Calendar.

**NestJS 12 + Mongoose 9 + MongoDB**, en ESM y con TypeScript estricto.

La interfaz web vive en un repositorio aparte:
[`recetas-front`](https://github.com/lbo2/recetas-front).

## Que resuelve

Guarda recetas reutilizables, planifica las comidas de cada semana y **genera
solo los recordatorios de preparacion anticipada**: si los porotos del miercoles
hay que dejarlos en remojo, el recordatorio del martes a las 20:00 aparece sin
que nadie lo cree. Todo el calculo ocurre en el backend y se refleja en Google
Calendar.

El calculo de fechas es lo delicado del dominio: una anticipacion de "un dia" es
un desplazamiento de **calendario**, no una resta de 24 horas, porque en los
cambios de horario de Chile ambas cosas difieren en una hora.

## Puesta en marcha

```bash
# 1. MongoDB de desarrollo
docker compose up -d                 # localhost:27017
                                     # mongo-express en http://localhost:8081

# 2. Dependencias y configuracion
cp .env.example .env                 # ajustar si corresponde
npx npm@11 install
npm run start:dev                    # http://localhost:3000/api
```

> **Instalar con npm 11.** `npm 10.9.8` falla al resolver el arbol de peers de
> vitest 4 con `Cannot read properties of null (reading 'edgesOut')`. No hace
> falta cambiar el npm global: basta `npx npm@11`.

Comprobaciones rapidas:

- `curl http://localhost:3000/api/health` responde `status: ok` y
  `database: connected`.
- La documentacion Swagger queda en <http://localhost:3000/api/docs>.

Requiere **Node.js 22.22.3 o superior**.

## Despliegue

El plan completo para un VPS esta en [`DEPLOY.md`](DEPLOY.md): nginx con un
subdominio por proyecto, certbot, pm2 con una sola instancia, base de datos
externa, respaldos y comprobaciones posteriores.

> En produccion los indices **no** se crean al arrancar. Hay que ejecutar
> `npm run indexes:sync` una vez por despliegue. Siete de ellos son unicos y son
> el mecanismo que impide ingredientes duplicados, comidas repetidas y tareas
> generadas dos veces; sin ellos esas garantias desaparecen sin dar ningun
> error. La API lo advierte en cada arranque.

## Arquitectura

### Modulos del backend

```
AppConfigModule     configuracion validada del entorno y ajustes en caliente
CommonModule        utilidades transversales (fechas en la zona configurada)
DatabaseModule      conexion a MongoDB
LoggingModule       logging estructurado con identificador por solicitud
ConfigurationModule preferencias editables: zona horaria, horarios, duraciones
IngredientsModule   catalogo de ingredientes
RecipesModule       recetas, sus ingredientes y sus tareas previas
MealPlansModule     semanas y el tablero de siete dias
MealAssignmentsModule  comidas asignadas a un dia
PreparationTasksModule generacion y estado de los recordatorios
GoogleCalendarModule   OAuth, cifrado de tokens y sincronizacion
DashboardModule     resumen de inicio, solo lectura
```

Las dependencias van en una sola direccion:

```
Dashboard ─┬─> MealAssignments ─┬─> MealPlans ──> PreparationTasks ─┬─> GoogleCalendar
           │                    ├─> Recipes ──> Ingredients         │
           │                    └─> PreparationTasks                │
           └─> todos los anteriores                   Configuration ─┘
```

Cuando dos modulos se necesitan mutuamente, el de abajo registra el **esquema**
del otro con `MongooseModule.forFeature` en lugar de importar su servicio. Por
ejemplo, las recetas consultan la coleccion de comidas para impedir borrar una
receta en uso, sin depender del modulo que las asigna. Es lo que mantiene el
grafo sin ciclos.

### Modelo de datos

```
ingredients          catalogo reutilizable, con nombre normalizado unico
recipes              referencia ingredientes; embebe instrucciones y plantillas
                     de tareas previas
mealplans            una semana (lunes a domingo) por dueno
mealassignments      una receta en un dia y un tipo de comida
preparationtasks     copia concreta de una plantilla, con fecha y estado
appsettings          preferencias del usuario
googlecalendarconnections  cuenta conectada, con los tokens cifrados
calendareventdeletions     eventos pendientes de borrar en Google
```

Todas las entidades llevan `ownerId` indexado. No hay autenticacion todavia: se
usa un identificador fijo, y los indices unicos ya lo incluyen para que agregar
login mas adelante no obligue a migrar datos ni indices.

## API

Documentacion interactiva en <http://localhost:3000/api/docs> (Swagger). Resumen:

| Metodo | Ruta | Para que |
|---|---|---|
| `GET` | `/api/health` | Estado del servicio, la base y la zona horaria |
| `GET` | `/api/dashboard` | Resumen de inicio |
| `GET` | `/api/configuration` | Preferencias en uso y valores del entorno |
| `PATCH` | `/api/configuration` | Cambiar zona horaria, horarios y duraciones |
| `POST` | `/api/configuration/reset` | Volver a los valores del `.env` |
| `GET` | `/api/ingredients` | Catalogo, con la cantidad de recetas que usa cada uno |
| `POST` | `/api/ingredients` | Crear un ingrediente |
| `GET` | `/api/ingredients/:id` | Un ingrediente con su uso |
| `PATCH` | `/api/ingredients/:id` | Renombrar, cambiar su unidad o desactivarlo |
| `POST` | `/api/ingredients/:id/merge` | Fusionarlo en otro, trasladando las recetas |
| `DELETE` | `/api/ingredients/:id` | Eliminarlo si no esta en uso |
| `GET` | `/api/recipes` | Listado con busqueda, filtros y paginacion |
| `GET` | `/api/recipes/tags` | Etiquetas en uso con su cantidad |
| `GET` | `/api/recipes/:id` | Receta con los ingredientes resueltos |
| `POST` | `/api/recipes` | Crear |
| `PATCH` | `/api/recipes/:id` | Actualizar |
| `DELETE` | `/api/recipes/:id` | Eliminar si no esta planificada |
| `GET` | `/api/meal-plans` | Semanas planificadas |
| `GET` | `/api/meal-plans/week?date=` | Tablero de siete dias con comidas y tareas |
| `POST` | `/api/meal-plans` | Crear la semana de una fecha |
| `GET` | `/api/meal-plans/:id` | Una planificacion |
| `PATCH` | `/api/meal-plans/:id` | Nombre y observaciones |
| `POST` | `/api/meal-plans/:id/copy` | Copiar la semana a otra |
| `DELETE` | `/api/meal-plans/:id` | Vaciar la semana, en cascada |
| `POST` | `/api/meal-assignments` | Asignar una receta a un dia |
| `GET` | `/api/meal-assignments` | Comidas, con filtros por rango |
| `GET` | `/api/meal-assignments/upcoming` | Proximas comidas |
| `GET` | `/api/meal-assignments/:id` | Una comida |
| `PATCH` | `/api/meal-assignments/:id` | Mover de dia, hora, receta o porciones |
| `DELETE` | `/api/meal-assignments/:id` | Quitarla, con sus tareas |
| `GET` | `/api/preparation-tasks` | Recordatorios, con filtros |
| `GET` | `/api/preparation-tasks/grouped` | Los mismos, agrupados por dia |
| `GET` | `/api/preparation-tasks/upcoming` | Pendientes de los proximos dias |
| `GET` | `/api/preparation-tasks/overdue` | Pendientes cuya hora ya paso |
| `GET` | `/api/preparation-tasks/summary` | Cantidad por estado |
| `GET` | `/api/preparation-tasks/:id` | Un recordatorio |
| `PATCH` | `/api/preparation-tasks/:id/status` | Completar, cancelar o reabrir |
| `POST` | `/api/preparation-tasks/regenerate` | Recalcular por comida o por receta |
| `GET` | `/api/google-calendar/status` | Estado de la integracion |
| `GET` | `/api/google-calendar/auth` | URL de autorizacion |
| `GET` | `/api/google-calendar/calendars` | Calendarios donde se puede escribir |
| `PATCH` | `/api/google-calendar/calendar` | Elegir el calendario de destino |
| `PATCH` | `/api/google-calendar/auto-sync` | Activar o desactivar la sincronizacion |
| `POST` | `/api/google-calendar/sync` | Sincronizar ahora |
| `DELETE` | `/api/google-calendar/disconnect` | Desconectar la cuenta |

`GET /api/google-calendar/callback` existe para que Google devuelva al usuario;
no lo llama el frontend.

### Forma de los errores

Todas las respuestas de error comparten la misma forma:

```json
{
  "statusCode": 409,
  "error": "Conflict",
  "message": "Ya existe el ingrediente \"Zapallo camote\".",
  "code": "INGREDIENT_DUPLICATE",
  "meta": { "ingredientId": "6b1558653cfd168a1711f36a" },
  "path": "/api/ingredients",
  "timestamp": "2026-12-06T12:00:00.000Z"
}
```

`code` es estable y esta pensado para que el cliente distinga casos sin tener
que leer el mensaje. `meta` aparece cuando el cliente necesita algo para poder
continuar, como el identificador del registro que ya existia.

## Configuracion

Todas las variables estan documentadas en [`.env.example`](.env.example). Las
imprescindibles para desarrollo son `MONGODB_URI` y `APP_TIMEZONE`; las de Google
Calendar (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`,
`TOKEN_ENCRYPTION_KEY`) solo se necesitan para la sincronizacion. Sin ellas el
resto de la aplicacion funciona con normalidad.

La validacion corre al arrancar: si falta una variable obligatoria o tiene un
formato invalido, el proceso no levanta en lugar de fallar mas tarde con un
error poco descriptivo.

Las preferencias que el usuario cambia desde la pantalla de configuracion (zona
horaria, horarios, duraciones) se guardan en MongoDB y manda lo guardado; el
`.env` solo aporta los valores de partida.

## Scripts de mantenimiento

Los dos primeros son idempotentes y aceptan `--dry-run` para revisar antes de
escribir.

```bash
# Copiar el contenido de una base a otra
node --env-file=.env scripts/migrate-data.mjs --dry-run
node --env-file=.env scripts/migrate-data.mjs

# Convertir recetas con ingredientes en texto al catalogo de ingredientes
node --env-file=.env scripts/migrate-ingredients.mjs --dry-run
node --env-file=.env scripts/migrate-ingredients.mjs

# Crear los indices que declaran los esquemas (obligatorio en produccion)
npm run indexes:sync
```

## Convenciones para trabajar en este repositorio

Estan en [`AGENTS.md`](AGENTS.md): los detalles de ESM y Mongoose que hacen
fallar el arranque, las reglas de negocio que no se deben romper y la razon de
cada decision estructural.

## Base de datos: local y remota

El proyecto funciona contra cualquier MongoDB 7 u 8. `MONGODB_URI` decide cual
se usa y **debe incluir el nombre de la base al final de la ruta**; una URI
copiada de mongosh normalmente termina en `/?authSource=admin` y hay que
agregarselo:

```
mongodb://usuario:clave@host:27017/recetas?authSource=admin&retryWrites=true&appName=recetas-api
```

### Migrar datos de una base a otra

`scripts/migrate-data.mjs` copia el contenido de una base a otra sin
destruir nada en el destino:

```bash

# 1. Definir el destino en .env
echo 'TARGET_MONGODB_URI=mongodb://usuario:clave@host:27017/recetas?authSource=admin' >> .env

# 2. Revisar que haria, sin escribir
node --env-file=.env scripts/migrate-data.mjs --dry-run

# 3. Ejecutar
node --env-file=.env scripts/migrate-data.mjs
```

Caracteristicas del script:

- Escribe cada documento con `replaceOne` + `upsert` sobre su `_id`, por lo que
  **es idempotente**: ejecutarlo dos veces deja el mismo resultado y un corte de
  red se resuelve reintentando.
- **Nunca borra** documentos ni colecciones del destino.
- Replica los indices de cada coleccion.
- Se niega a correr si el origen y el destino son la misma base.
- `--only coleccion1,coleccion2` limita el alcance; `--source` y `--target`
  permiten indicar las URIs por linea de comandos.

Para volver a la base local basta cambiar `MONGODB_URI` en el `.env` y reiniciar
`recetas-api`; el `.env.example` deja las dos variantes documentadas.

## Catalogo de ingredientes

Los ingredientes son una coleccion propia y las recetas los **referencian** en
lugar de guardar su nombre como texto:

```
ingredients:         { name, nameNormalized, defaultUnit, notes, isActive }
Recipe.ingredients:  [{ ingredientId -> ref, quantity, unit, notes }]
```

`nameNormalized` (minusculas, sin acentos, espacios colapsados) tiene un indice
unico por dueno. Es lo que hace que "Cebolla", "cebolla" y " CEBOLLA " sean el
mismo ingrediente y que el catalogo no se llene de variantes.

Que sea una referencia y no una copia tiene dos consecuencias buscadas:
renombrar un ingrediente se refleja en todas las recetas, y un inventario podra
sumar lo que se necesita del mismo ingrediente a traves de recetas distintas.

**En el formulario de recetas** se escribe y el campo autocompleta desde el
catalogo, proponiendo la unidad habitual del ingrediente. Si no existe, la
ultima opcion de la lista es "Crear ... en el catalogo". Escribir un nombre sin
elegirlo de la lista no es valido: es lo que evita que un error de tipeo cree
una entrada nueva en silencio.

**La pantalla Ingredientes** permite buscar, crear, editar, desactivar,
eliminar los que no se usan y **fusionar** duplicados que entraron por caminos
distintos ("Zapallo" y "Zapallo camote"). Al fusionar, las recetas pasan al
ingrediente de destino y, si alguna usaba los dos, las cantidades se suman
cuando la unidad coincide.

Para editar se pulsa el nombre del ingrediente o el lapiz de su fila.
Renombrarlo se refleja de inmediato en todas las recetas que lo usan, porque la
receta guarda la referencia y no el texto.

**Tambien se edita desde la receta**: cada linea de ingrediente tiene un lapiz
que abre el mismo editor sin abandonar el formulario. Es el caso habitual,
descubrir al escribir una receta que el ingrediente tenia el nombre mal o la
unidad habitual equivocada. Al guardar se actualiza el nombre de la linea, pero
**no su unidad**: la unidad de una linea pertenece a la receta, no al catalogo.

Eliminar un ingrediente en uso devuelve 409: la alternativa es desactivarlo, con
lo que desaparece del autocompletado pero las recetas que ya lo usan lo siguen
mostrando.

### Migrar recetas con ingredientes en texto

Las recetas anteriores al catalogo se convierten con:

```bash
node --env-file=.env scripts/migrate-ingredients.mjs --dry-run
node --env-file=.env scripts/migrate-ingredients.mjs
```

El script recoge los nombres distintos, deduce la unidad habitual de cada uno a
partir de la mas usada en las recetas, crea el catalogo y reescribe las recetas.
Es idempotente: las lineas que ya tienen `ingredientId` se dejan intactas.

## Preferencias configurables

La pantalla **Configuracion** permite cambiar, sin tocar el servidor:

- la zona horaria de la aplicacion,
- las horas por defecto del desayuno, el almuerzo y la cena,
- la duracion de los eventos de comida y de los recordatorios.

Los valores del `.env` son el punto de partida: la primera vez se copian a la
base de datos y a partir de ahi manda lo guardado. El boton **Valores del
servidor** descarta las preferencias y vuelve al `.env`.

**Cambiar la zona horaria recalcula la planificacion.** El dia y la hora de cada
comida no cambian, porque son el dato de negocio, pero su instante UTC se vuelve
a calcular en la zona nueva y con el las tareas pendientes; despues se
resincroniza el calendario. Las tareas completadas o canceladas no se tocan. Las
horas por defecto, en cambio, solo afectan a las comidas nuevas: una comida ya
planificada conserva la hora que se le asigno.

## Conectar Google Calendar

La integracion esta implementada y probada, pero necesita credenciales de **tu**
cuenta de Google Cloud: Google no permite distribuirlas. Sin ellas la aplicacion
funciona completa y solo queda desactivada la sincronizacion, con un aviso en la
pantalla de configuracion que indica que falta.

### 1. Crear las credenciales en Google Cloud

1. Entra a <https://console.cloud.google.com> y crea un proyecto (o usa uno que
   ya tengas).
2. **APIs y servicios → Biblioteca**: busca *Google Calendar API* y pulsa
   **Habilitar**.
3. **APIs y servicios → Pantalla de consentimiento de OAuth**:
   - Tipo de usuario: **Externo**.
   - Completa el nombre de la aplicacion y tu correo de contacto.
   - En **Usuarios de prueba**, agrega la cuenta de Google con la que vas a
     conectarte. Mientras la aplicacion este en modo de prueba, solo esas
     cuentas pueden autorizarla.
4. **APIs y servicios → Credenciales → Crear credenciales → ID de cliente de
   OAuth**:
   - Tipo de aplicacion: **Aplicacion web**.
   - En **URI de redireccionamiento autorizados** agrega exactamente:
     `http://localhost:3000/api/google-calendar/callback`
   - Guarda y copia el **ID de cliente** y el **secreto de cliente**.

### 2. Configurar el servidor

En `.env`:

```bash
GOOGLE_CLIENT_ID=<el ID de cliente>
GOOGLE_CLIENT_SECRET=<el secreto de cliente>
GOOGLE_REDIRECT_URI=http://localhost:3000/api/google-calendar/callback

# Clave de 32 bytes con la que se cifran los tokens antes de guardarlos.
# Generar con:
#   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
TOKEN_ENCRYPTION_KEY=<64 caracteres hexadecimales>
```

Reinicia `recetas-api` y abre <http://localhost:4200/configuracion>. El boton
**Conectar con Google** te lleva a la pantalla de permisos; al volver, elige el
calendario de destino.

> El `GOOGLE_REDIRECT_URI` del `.env` y el de Google Cloud tienen que coincidir
> caracter por caracter, incluido el puerto. Si no coinciden, Google responde
> `redirect_uri_mismatch`.

### Permisos que se solicitan

| Permiso | Para que |
|---|---|
| `openid`, `email` | Mostrar con que cuenta quedo conectado |
| `calendar.events` | Crear, actualizar y borrar los eventos de la aplicacion |
| `calendar.readonly` | Listar tus calendarios para que elijas el de destino |

No se piden permisos de escritura sobre otros datos de la cuenta.

### Problemas frecuentes al conectar

**"Acceso bloqueado: recetas no ha completado el proceso de verificacion de
Google"**

La pantalla de consentimiento esta en estado *Testing* y la cuenta con la que
inicias sesion no figura como usuario de prueba. Los permisos de calendario son
sensibles para Google, de modo que en ese estado solo las cuentas listadas
pueden autorizar.

Solucion: en **Google Auth Platform → Publico** (antes *Pantalla de
consentimiento de OAuth*), seccion **Usuarios de prueba**, agrega la direccion
de Gmail exacta con la que vas a conectarte y guarda. Los cambios tardan un par
de minutos en propagarse. Debe ser la misma cuenta que eliges en la pantalla de
Google.

Alternativa: pulsar **Publicar aplicacion**. Cualquier cuenta podra autorizar y
el refresh token deja de caducar; apareceera una advertencia de "aplicacion no
verificada" que se salta con *Configuracion avanzada → Ir a recetas*. Para un
uso personal con permisos de calendario no hace falta pasar la verificacion de
Google.

**`redirect_uri_mismatch`**

El `GOOGLE_REDIRECT_URI` del `.env` y el URI autorizado en Google Cloud no
coinciden caracter por caracter. Revisa el puerto y que no sobre una barra al
final.

**"Requiere volver a autorizar" al cabo de unos dias**

Es el vencimiento del refresh token en modo *Testing*, descrito abajo. Basta
pulsar el boton para reconectar.

### Advertencia sobre el modo de prueba

Mientras la pantalla de consentimiento este en estado **Testing**, Google
**caduca el refresh token a los siete dias**. Cuando pase, la pantalla de
configuracion mostrara *Requiere volver a autorizar* y basta pulsar el boton
para reconectar. Para que la conexion sea permanente hay que publicar la
aplicacion en Google Cloud (**Publicar aplicacion**), lo que para un uso
personal con permisos de calendario no requiere verificacion.

### Que se sincroniza

| Elemento | Evento | Recordatorio |
|---|---|---|
| Comida planificada | `🍽️ Almuerzo: Porotos granados` | Los que tengas por defecto en el calendario |
| Tarea de preparacion | `🫘 Remojar los porotos` | Aviso a la hora exacta de la tarea |

Las duraciones se controlan con `DEFAULT_MEAL_DURATION_MINUTES` (60 por defecto)
y `DEFAULT_TASK_DURATION_MINUTES` (15).

## Pruebas

```bash
npm test              # unitarias
npm run test:e2e      # extremo a extremo; requiere MongoDB levantado
npm run test:cov      # cobertura
npm run lint          # oxlint con informacion de tipos; debe quedar sin avisos
```

Las pruebas de extremo a extremo **no corren contra la base real**: crean y
borran datos, de modo que `test/setup-e2e.ts` fija `MONGODB_URI` a una base
dedicada antes de que la aplicacion lea su configuracion. Por defecto usa
`mongodb://localhost:27017/recetas_e2e`, el MongoDB de `docker compose`; con
`E2E_MONGODB_URI` se puede apuntar a otro servidor. La base se borra al
terminar.

Lo que cubren, por si hay que tocar algo de esto:

| Area | Donde |
|---|---|
| Calculo de la fecha de un recordatorio, con los cambios de horario de Chile | `common/utils/datetime.util.spec.ts` |
| Generacion de tareas: idempotencia, preservacion de lo completado, limpieza | `preparation-tasks/task-generator.service.spec.ts` |
| Copia de una semana conservando la hora de pared | `meal-plans/meal-plans.service.spec.ts` |
| Tablero de siete dias | `meal-plans/meal-plans.service.spec.ts` |
| Sincronizacion idempotente con Google y reintentos | `google-calendar/services/calendar-sync.service.spec.ts` |
| Cifrado de tokens y deteccion de manipulacion | `google-calendar/services/token-cipher.service.spec.ts` |
| Conexion con Google: refresh token, reautorizacion, desconexion | `google-calendar/google-calendar.service.spec.ts` |
| Normalizacion de nombres y fusion de ingredientes | `ingredients/ingredients.service.spec.ts` |
| Cambio de zona horaria recalculando la planificacion | `configuration/configuration.service.spec.ts` |
| Tipos de los campos de referencia, que fallan en silencio | `database/schema-types.spec.ts` |
| Recorrido completo por HTTP | `test/core-flow.e2e-spec.ts` |

## Decisiones tecnicas relevantes

1. **Las asignaciones de comidas son documentos independientes**, no estan
   embebidas en la planificacion semanal. Cada una mantiene su propio
   identificador de evento de Google Calendar y su estado de sincronizacion, lo
   que permite actualizar un evento sin reescribir la semana completa.
2. **Preparado para multiples usuarios**: todas las entidades llevan `ownerId`
   indexado. Mientras no exista autenticacion se usa un identificador fijo, de
   modo que agregar login mas adelante no obliga a migrar datos ni indices.
3. **Toda la aritmetica de fechas usa Luxon sobre `America/Santiago`.** La
   anticipacion expresada en dias es un desplazamiento de calendario, no una
   resta de 24 horas: en los cambios de horario de Chile (primer domingo de
   septiembre y de abril) ambas cosas difieren en una hora. Las pruebas de
   `src/common/utils/datetime.util.spec.ts` cubren esos casos.
4. **El dia calendario y la hora de pared son el dato de negocio**; el instante
   UTC es una derivacion que se guarda para sincronizar el calendario. Asi una
   comida planificada "el miercoles a las 13:00" no se corre de dia al cambiar
   la zona del servidor.
5. **MongoDB en modo standalone, sin transacciones multi-documento.** Las
   operaciones de generacion de tareas y de sincronizacion son idempotentes y se
   pueden reintentar, lo que evita la complejidad de operar un replica set en
   desarrollo.
6. **Los tokens de Google se cifran con AES-256-GCM** antes de guardarse y nunca
   se exponen al frontend.
7. **Las tareas de preparacion son una copia, no una referencia.** Cada tarea
   guarda su nombre, su descripcion y los parametros con que se calculo, mas un
   resumen de la comida que la origino. Asi, editar una receta no altera las
   tareas ya generadas y una tarea completada conserva el texto que el usuario
   leyo cuando la ejecuto. Para aplicar un cambio de receta a la planificacion
   futura existe una accion explicita (`POST /preparation-tasks/regenerate`).
8. **La generacion de tareas es idempotente por `(comida, plantilla)`**, con un
   indice unico que lo garantiza. Recalcular mil veces la misma comida deja
   siempre las mismas tareas. Las completadas y las canceladas no se recalculan
   ni se vuelven a crear; de ellas solo se actualiza el vinculo con la semana
   cuando la comida se mueve, porque es ese campo el que usa el borrado en
   cascada.
9. **Los identificadores de los eventos de Google son deterministas**, derivados
   del identificador del documento (`meal<id>`, `task<id>`). El hexadecimal de
   un ObjectId cumple el alfabeto que exige Google. Es lo que hace la
   sincronizacion idempotente de verdad: si se perdiera el `googleEventId`
   guardado, un reintento intentaria crear el mismo identificador, Google
   responderia que ya existe y la operacion pasaria a ser una actualizacion. No
   hay forma de duplicar un evento.
10. **Los borrados de eventos se encolan en una coleccion**, no se envian a
    Google en el momento. Al eliminar una comida desaparece el documento que
    guarda el identificador remoto, de modo que primero se anota el borrado y
    despues se elimina. Asi la operacion local no depende de que la API externa
    responda, y un fallo de Google se reintenta en lugar de dejar un evento
    huerfano en el calendario.
11. **Los campos de referencia se declaran con `SchemaTypes.ObjectId`**, no con
    `Types.ObjectId`. El segundo es la clase BSON de tiempo de ejecucion:
    Mongoose no la reconoce como tipo de esquema, cae a `Mixed` y deja de
    convertir los strings, con lo que las consultas por identificadores en texto
    devuelven cero resultados sin ningun error. Hay una prueba
    (`src/database/schema-types.spec.ts`) que vigila esto.

## Estado del desarrollo

El proyecto se construyo por etapas. Las que tocan la interfaz estan tambien en
[`recetas-front`](https://github.com/lbo2/recetas-front).

- [x] **Etapa 1** Estructura inicial, configuracion, MongoDB y arquitectura base
- [x] **Etapa 2** Administracion de recetas
- [x] **Etapa 3** Planificacion semanal y asignacion de recetas
- [x] **Etapa 4** Generacion automatica de tareas y recordatorios
- [x] **Etapa 5** Integracion con Google Calendar
- [x] **Etapa 6** Dashboard, configuracion y mejoras visuales
- [x] **Catalogo de ingredientes** (ampliacion): ingredientes reutilizables con autocompletado
- [x] **Etapa 7** Pruebas, documentacion y revision integral
