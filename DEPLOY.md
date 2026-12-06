# Despliegue en el VPS de Hostinger

Plan adaptado a tu infraestructura: un VPS de Hostinger donde ya alojas otros
proyectos, un dominio con un subdominio por proyecto, nginx como proxy inverso y
certbot para los certificados.

El sistema son **dos repositorios independientes** que se despliegan juntos:

| Repositorio | Que es | Donde queda en el VPS |
|---|---|---|
| [`recetas-api`](https://github.com/lbo2/recetas-api) | API NestJS | `/var/www/recetas/api` |
| [`recetas-front`](https://github.com/lbo2/recetas-front) | SPA Angular | `/var/www/recetas/front` |

Este documento vive en el repositorio de la API porque ahi esta la complejidad
del despliegue, pero cubre los dos.

Sustituye en todo el documento:

| Marcador | Ejemplo |
|---|---|
| `TU_DOMINIO` | `midominio.com` |
| `recetas.TU_DOMINIO` | subdominio del frontend |
| `api-recetas.TU_DOMINIO` | subdominio de la API |
| `USUARIO` | tu usuario del VPS, no root |

---

## 0. Lo que cambia respecto a tu entorno actual

Cuatro diferencias que conviene tener claras antes de empezar.

**La base de datos es externa y empieza vacia.** Produccion no usa el MongoDB de
Hostinger: apunta a otro servidor. Eso tiene dos consecuencias practicas:

- Hay que **crear los indices a mano** en el primer despliegue (seccion 5). No
  es opcional, y mas abajo se explica por que.
- La cuenta de Google se conecta **desde cero** en produccion, porque los tokens
  guardados viven en la otra base.

**Hay que decidir si produccion arranca limpia o con tus datos actuales.** Tus 6
recetas, 18 ingredientes y la planificacion de diciembre estan hoy en la base de
Hostinger. Si las quieres en produccion, se copian con el script de migracion
(seccion 9); si prefieres empezar de cero, no hay nada que hacer.

**El MongoDB de Hostinger pasa a ser solo de desarrollo.** Sigue aceptando
conexiones desde cualquier parte, en el puerto 27017, sin cifrar. Ya no es la
base de produccion, pero ahi siguen tus datos: conviene cerrar el puerto y
alcanzarlo por un tunel SSH cuando lo necesites.

```bash
# En el VPS
sudo ufw status                      # revisar las reglas actuales
sudo ufw delete allow 27017          # o la regla equivalente que tengas

# Desde tu equipo, cuando necesites la base de desarrollo
ssh -L 27017:127.0.0.1:27017 USUARIO@TU_DOMINIO
# y apunta tu .env local a mongodb://localhost:27017
```

**Una sola instancia.** Dos piezas no soportan varias copias en paralelo: el
parametro `state` de OAuth se guarda en memoria y la tarea programada que
reintenta las sincronizaciones correria duplicada. Configura pm2 en modo `fork`
con una instancia, no en `cluster`. Si algun dia hace falta escalar, hay que
mover el `state` a un almacen compartido y poner un cerrojo en la tarea.

**La zona horaria del VPS no importa.** La aplicacion no usa la hora del
sistema: la zona la decide `APP_TIMEZONE` y las preferencias guardadas en la
base. No hace falta tocar el reloj del servidor.

## 1. Requisitos en el VPS

```bash
node --version      # necesita >= 22.22.3 (lo exige Angular 22)
npm --version
nginx -v
certbot --version
pm2 --version
```

Si Node es anterior a 22.22.3, actualizalo con nvm o con el repositorio de
NodeSource. **El build de Angular falla con versiones menores.**

Para instalar las dependencias de la API hace falta **npm 11**: npm 10.9.8 no
resuelve el arbol de peers de vitest 4 y falla con
`Cannot read properties of null (reading 'edgesOut')`. No hace falta cambiar el
npm global, basta invocarlo con `npx npm@11`.

---

## 2. Decision: como alcanza el frontend a la API

El build de produccion del frontend llama a la API en la **ruta relativa**
`/api` (`recetas-front/src/environments/environment.production.ts`). Hay dos
formas de resolverlo y la eleccion cambia la configuracion de nginx.

### Opcion A, recomendada: cada subdominio sirve lo suyo y el del frontend ademas delega `/api`

- `recetas.TU_DOMINIO` sirve el SPA **y** reenvia `/api/` al backend.
- `api-recetas.TU_DOMINIO` sirve la API, para el callback de Google y para
  poder llamarla directamente.

Ventajas: no hay CORS ni peticiones preflight, no hay que tocar el codigo del
frontend, y cada proyecto conserva su subdominio como en tus otros despliegues.

### Opcion B: el frontend llama al subdominio de la API por su URL absoluta

Requiere editar `environment.production.ts`:

```ts
export const environment = {
  production: true,
  apiBaseUrl: 'https://api-recetas.TU_DOMINIO/api',
  timezone: 'America/Santiago',
} as const;
```

Y declarar el origen en el `.env` del backend:

```bash
CORS_ORIGINS=https://recetas.TU_DOMINIO
```

Es igual de valida, pero suma una peticion preflight a cada llamada y un punto
mas donde equivocarse. El resto del documento asume la **opcion A**.

---

## 3. Codigo y variables de entorno

```bash
ssh USUARIO@TU_DOMINIO
sudo mkdir -p /var/www/recetas && sudo chown USUARIO:USUARIO /var/www/recetas
cd /var/www/recetas

git clone https://github.com/lbo2/recetas-api.git api
git clone https://github.com/lbo2/recetas-front.git front
```

Si los repositorios son privados, usa SSH (`git@github.com:lbo2/recetas-api.git`)
con una clave de despliegue en el VPS, o un token en la URL.

Crea `/var/www/recetas/api/.env`:

```bash
NODE_ENV=production
PORT=3000

# Solo accesible desde el propio servidor: nginx es la unica puerta de entrada.
HOST=127.0.0.1

# Un nginx por delante. Asi los logs registran la IP real del cliente.
TRUST_PROXY_HOPS=1

API_PREFIX=api
LOG_LEVEL=info

# Base externa. Dos formas segun el proveedor:
#
#   Servicio gestionado con replica set (Atlas y similares):
#     mongodb+srv://USUARIO:CLAVE@cluster.xxxxx.mongodb.net/recetas?retryWrites=true&w=majority&appName=recetas-api
#
#   Servidor propio en otra maquina, con TLS:
#     mongodb://USUARIO:CLAVE@host:27017/recetas?authSource=admin&tls=true&retryWrites=true
#
# El nombre de la base va en la ruta; si falta, la aplicacion no arranca.
MONGODB_URI=...

# Los indices se crean con "npm run indexes:sync" en cada despliegue, no en
# cada arranque. Dejarlo vacio equivale a false cuando NODE_ENV=production.
MONGODB_AUTO_INDEX=false

APP_TIMEZONE=America/Santiago

# Con la opcion A no se usa CORS, pero se deja declarado por si acaso.
CORS_ORIGINS=https://recetas.TU_DOMINIO
FRONTEND_URL=https://recetas.TU_DOMINIO

# La documentacion interactiva no tiene por que quedar publica.
SWAGGER_ENABLED=false

DEFAULT_MEAL_DURATION_MINUTES=60
DEFAULT_TASK_DURATION_MINUTES=15
DEFAULT_BREAKFAST_TIME=08:30
DEFAULT_LUNCH_TIME=13:00
DEFAULT_DINNER_TIME=20:30

GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_REDIRECT_URI=https://api-recetas.TU_DOMINIO/api/google-calendar/callback
GOOGLE_SYNC_AUTO=true

# Ver la advertencia de abajo antes de poner un valor nuevo.
TOKEN_ENCRYPTION_KEY=...
```

```bash
chmod 600 api/.env              # contiene credenciales
```

> **Genera una clave de cifrado nueva para produccion.** Como la base es otra,
> no hay tokens guardados que descifrar: la cuenta de Google se conecta desde
> cero. Usar una clave distinta de la de desarrollo es lo correcto, para que un
> entorno no pueda leer los tokens del otro.
>
> ```bash
> node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
> ```
>
> Guardala en un gestor de contrasenas. Si se pierde, los tokens almacenados
> quedan ilegibles y hay que reconectar la cuenta.

### Permitir la conexion desde el VPS

Si el proveedor filtra por IP (Atlas lo hace por defecto), agrega la IP publica
del VPS a la lista de acceso antes de arrancar:

```bash
curl -s https://api.ipify.org     # en el VPS, para saber que IP declarar
```

Sin eso, la API arranca pero `/api/health` responde `database: disconnected`.

---

## 4. Construir

El build de Angular necesita cerca de 1,5 GB de memoria. Si tu VPS es ajustado,
constrúyelo en tu equipo y sube solo `dist/`.

```bash
cd /var/www/recetas/api
npx npm@11 ci
npm run build                  # genera dist/main.js

cd ../front
npm ci
npm run build                  # genera dist/recetas-front/browser/
```

Los dos repositorios versionan su `package-lock.json`, que es lo que `npm ci`
exige y lo que garantiza que el servidor instale las mismas versiones que se
probaron.

Comprueba que el estatico quedo donde corresponde:

```bash
ls dist/recetas-front/browser/index.html
```

---

## 5. Crear los indices (obligatorio en el primer despliegue)

En produccion Mongoose **no crea los indices al arrancar**, para no
reconstruirlos en cada reinicio. Hay que crearlos de forma explicita:

```bash
cd /var/www/recetas/api
npm run indexes:sync
```

Imprime los indices de cada coleccion, marcando con `+` los que acaba de crear.
Es idempotente: ejecutarlo de nuevo informa `0 indices creados`.

> **Esto no es una optimizacion que se pueda dejar para despues.** Siete de esos
> indices son `unique`, y son el mecanismo que impide:
>
> - ingredientes duplicados con el mismo nombre normalizado,
> - la misma receta dos veces en el mismo dia y comida, que es lo que hace
>   **idempotente la copia de una semana**,
> - mas de una tarea por plantilla y comida, que es lo que hace **idempotente la
>   generacion de recordatorios**,
> - mas de una planificacion por semana, de conexion de Google y de preferencias.
>
> Sin ellos la aplicacion funciona con normalidad, pero esas garantias
> desaparecen **sin dar ningun error**: un reintento duplicaria comidas o
> recordatorios en lugar de actualizarlos. Por eso la API avisa en cada arranque
> cuando los indices no se crean solos.

Hay que repetirlo en cualquier despliegue que agregue o cambie un indice. El
script usa los esquemas reales de la aplicacion, no una copia, de modo que no
pueden desincronizarse; tambien elimina los indices que ya no declara ningun
esquema, informando de cuales.

## 6. Servicio con pm2

Crea `/var/www/recetas/ecosystem.config.cjs`:

```js
module.exports = {
  apps: [
    {
      name: 'recetas-api',
      cwd: '/var/www/recetas/api',
      script: 'dist/main.js',
      // Una sola instancia: el state de OAuth vive en memoria y la tarea
      // programada de reintentos no debe duplicarse.
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '400M',
      env: { NODE_ENV: 'production' },
      error_file: '/var/log/recetas/api-error.log',
      out_file: '/var/log/recetas/api-out.log',
      time: true,
    },
  ],
};
```

```bash
sudo mkdir -p /var/log/recetas && sudo chown USUARIO:USUARIO /var/log/recetas

cd /var/www/recetas
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup          # ejecuta el comando que imprime, para que arranque solo

pm2 logs recetas-api --lines 50
curl -s http://127.0.0.1:3000/api/health
```

La API lee su `.env` desde `cwd`, de modo que `cwd` tiene que apuntar al clon
de `recetas-api`.

---

## 7. nginx

### Frontend: `/etc/nginx/sites-available/recetas.TU_DOMINIO`

```nginx
server {
    listen 80;
    server_name recetas.TU_DOMINIO;

    root /var/www/recetas/front/dist/recetas-front/browser;
    index index.html;

    access_log /var/log/nginx/recetas-front-access.log;
    error_log  /var/log/nginx/recetas-front-error.log;

    gzip on;
    gzip_types text/css application/javascript application/json image/svg+xml;
    gzip_min_length 1024;

    # Los nombres de archivo llevan hash: se pueden cachear sin miedo.
    location ~* \.(js|css|woff2?|png|jpg|jpeg|svg|ico)$ {
        expires 1y;
        add_header Cache-Control "public, immutable";
        try_files $uri =404;
    }

    # index.html nunca se cachea: es quien apunta a los bundles nuevos.
    location = /index.html {
        add_header Cache-Control "no-cache";
    }

    # La API, en el mismo origen que el SPA. Evita CORS por completo.
    location /api/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
    }

    # Angular es una aplicacion de una pagina: cualquier ruta cae en index.html
    # para que el router del navegador la resuelva.
    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

### API: `/etc/nginx/sites-available/api-recetas.TU_DOMINIO`

```nginx
server {
    listen 80;
    server_name api-recetas.TU_DOMINIO;

    access_log /var/log/nginx/recetas-api-access.log;
    error_log  /var/log/nginx/recetas-api-error.log;

    client_max_body_size 2m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/recetas.TU_DOMINIO /etc/nginx/sites-enabled/
sudo ln -s /etc/nginx/sites-available/api-recetas.TU_DOMINIO /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

---

## 8. DNS y certificados

En el panel de Hostinger, dos registros `A` apuntando a la IP del VPS:

```
recetas      A    92.113.33.243
api-recetas  A    92.113.33.243
```

Espera a que resuelvan (`dig +short recetas.TU_DOMINIO`) y luego:

```bash
sudo certbot --nginx -d recetas.TU_DOMINIO -d api-recetas.TU_DOMINIO
```

Certbot edita los dos vhosts, agrega los bloques `listen 443 ssl` y la
redireccion desde HTTP. La renovacion automatica ya viene con el paquete;
comprueba que funciona:

```bash
sudo certbot renew --dry-run
systemctl list-timers | grep certbot
```

---

## 9. Google Cloud

La URL de redireccion de desarrollo no sirve en produccion. En
**APIs y servicios → Credenciales → tu ID de cliente OAuth**, agrega a los URI
de redireccionamiento autorizados:

```
https://api-recetas.TU_DOMINIO/api/google-calendar/callback
```

Deja tambien el de desarrollo (`http://localhost:3000/...`) si vas a seguir
trabajando en local. Tiene que coincidir **caracter por caracter** con
`GOOGLE_REDIRECT_URI`, o Google responde `redirect_uri_mismatch`.

**Publica la aplicacion** en la pantalla de consentimiento. Mientras siga en
estado *Testing*, Google caduca el refresh token a los siete dias y hay que
reconectar cada semana. Para uso personal con permisos de calendario, publicar
no requiere pasar el proceso de verificacion.

### `FRONTEND_URL` tiene que estar bien antes de conectar la cuenta

Terminado el flujo, la API devuelve al navegador a
`FRONTEND_URL/configuracion?google=connected`. Si la variable no es una URL
absoluta con esquema, esa vuelta falla y el usuario ve un error del servidor en
la pantalla justo despues de haber autorizado la aplicacion. Desde esta version
el arranque rechaza el valor, de modo que el problema aparece aqui y no ahi:

```bash
grep '^FRONTEND_URL=' api/.env     # https://recetas.TU_DOMINIO, con https://
```

Si la pantalla muestra un error al volver de Google, el motivo esta en el log,
nunca en el navegador:

```bash
pm2 logs recetas-api --lines 100 --nostream | grep -i google
```

`Fallo la conexion con Google: <motivo>` da la causa real. Los dos motivos
habituales: `OAUTH_STATE_INVALID`, si pm2 corre con mas de una instancia (el
`state` vive en memoria del proceso; ver el paso 6), e `invalid_grant`, si
`GOOGLE_REDIRECT_URI` no coincide caracter por caracter con la consola.

---

## 10. Datos iniciales y entorno de desarrollo

Produccion arranca con la base vacia. Dos caminos.

### Empezar limpio

No hay nada que hacer: crea tus recetas desde la aplicacion. El catalogo de
ingredientes se va llenando solo al escribirlas.

### Copiar lo que ya tienes

Tus 6 recetas, 18 ingredientes y la planificacion de diciembre estan en la base
de Hostinger. Para llevarlos a produccion, desde tu equipo:

```bash
cd recetas-api

# Origen: la base de Hostinger (tu MONGODB_URI actual)
# Destino: la base de produccion
echo 'TARGET_MONGODB_URI=mongodb+srv://USUARIO:CLAVE@cluster.../recetas' >> .env

node --env-file=.env scripts/migrate-data.mjs --dry-run
node --env-file=.env scripts/migrate-data.mjs
```

El script escribe cada documento con `upsert` sobre su `_id`: **nunca borra nada
en el destino** y repetirlo deja el mismo resultado, de modo que un corte de red
se resuelve reintentando. Tambien replica los indices, aunque conviene correr
`npm run indexes:sync` en el VPS igualmente.

Si decides copiar, revisa primero que no arrastres los restos de prueba: quedan
comidas sueltas en las semanas del 30 de noviembre, 28 de diciembre y 31 de
agosto, ademas del ejemplo coherente del 7 al 20 de diciembre.

### El entorno de desarrollo

Tu `.env` local sigue apuntando a Hostinger, que ahora es solo de desarrollo.
Con el puerto 27017 cerrado, alcanzalo por el tunel SSH de la seccion 0, o
levanta el MongoDB local que trae este repositorio:

```bash
# en el clon de recetas-api
docker compose up -d
# y en su .env
MONGODB_URI=mongodb://localhost:27017/recetas
```

Que los dos entornos usen bases distintas evita que una comida de prueba
aparezca en tu calendario real.

## 11. Comprobaciones posteriores

```bash
# La API responde y ve la base
curl -s https://api-recetas.TU_DOMINIO/api/health

# El SPA carga
curl -sI https://recetas.TU_DOMINIO | head -1

# La API tambien responde en el mismo origen que el SPA (opcion A)
curl -s https://recetas.TU_DOMINIO/api/health

# La documentacion NO deberia estar publica
curl -sI https://api-recetas.TU_DOMINIO/api/docs | head -1   # se espera 404

# El puerto de Mongo de Hostinger ya no se alcanza desde fuera
nc -zv TU_DOMINIO 27017                                      # se espera fallo
```

Si `/api/health` responde `database: disconnected`, la causa suele ser la lista
de acceso del proveedor: falta la IP publica del VPS.

Comprueba tambien que los indices unicos existen de verdad:

```bash
cd /var/www/recetas/api && npm run indexes:sync   # debe decir 0 creados
```

Y en la aplicacion:

1. Abre `https://recetas.TU_DOMINIO/configuracion`.
2. Si el estado dice *Requiere volver a autorizar*, pulsa el boton: es el caso
   de la clave de cifrado nueva.
3. Comprueba el calendario de destino y pulsa **Sincronizar ahora**.
4. Revisa que el panel de inicio muestre tus comidas y recordatorios.

---

## 12. Actualizar

Cada repositorio se actualiza por separado. Si el cambio toca solo uno, basta
con ese.

```bash
# Backend
cd /var/www/recetas/api
git pull
npx npm@11 ci
npm run build
npm run indexes:sync        # idempotente: ejecutarlo siempre no hace dano
pm2 reload recetas-api

# Frontend
cd /var/www/recetas/front
git pull
npm ci
npm run build
```

Cuando un cambio abarca los dos —por ejemplo, un campo nuevo en una respuesta de
la API que el frontend consume— despliega **primero el backend**: una API con un
campo de mas no rompe al frontend antiguo, mientras que un frontend que espera
un campo que aun no existe si se rompe.

El frontend es estatico: nginx sirve los archivos nuevos sin recargar nada. Los
nombres llevan hash, de modo que los navegadores no se quedan con los viejos.

Antes de desplegar, que las pruebas pasen en el repositorio que vas a tocar:

```bash
# en recetas-api
npm run lint && npm test

# en recetas-front
npm test
```

Las pruebas de extremo a extremo (`npm run test:e2e`) necesitan un MongoDB y
**crean y borran datos**: usan una base aislada (`recetas_e2e`), pero no las
ejecutes en el VPS de produccion sin revisar antes `test/setup-e2e.ts`.

---

## 13. Respaldos

Si tu proveedor hace respaldos automaticos (los servicios gestionados suelen
incluirlos), comprueba la retencion y **prueba una restauracion**; con eso basta
y puedes saltarte esta seccion.

Si la base es un servidor propio sin respaldos, un volcado diario comprimido
desde el VPS. Si se pierde, se pierden las recetas, la planificacion y el
historial de tareas:

```bash
sudo mkdir -p /var/backups/recetas && sudo chown USUARIO:USUARIO /var/backups/recetas
crontab -e
```

```cron
# Respaldo diario a las 03:30, con 14 dias de historia
30 3 * * * mongodump --uri="TU_MONGODB_URI_DE_PRODUCCION" --archive=/var/backups/recetas/recetas-$(date +\%F).gz --gzip && find /var/backups/recetas -name 'recetas-*.gz' -mtime +14 -delete
```

Restaurar:

```bash
mongorestore --uri="TU_MONGODB_URI_DE_PRODUCCION" \
  --archive=/var/backups/recetas/recetas-2026-12-06.gz --gzip --drop
```

Prueba la restauracion al menos una vez, sobre una base de otro nombre. Un
respaldo que nunca se restauro no es un respaldo.

---

## 14. Volver atras

Al ser repositorios separados, se vuelve atras solo el que fallo.

```bash
# Backend
cd /var/www/recetas/api
git log --oneline -5
git checkout <commit-anterior>
npx npm@11 ci && npm run build
pm2 reload recetas-api

# Frontend
cd /var/www/recetas/front
git log --oneline -5
git checkout <commit-anterior>
npm ci && npm run build
```

Volver a la rama: `git checkout main`.

Si el problema es de datos y no de codigo, restaura el volcado del dia anterior.
Los eventos del calendario se recrean solos en la siguiente sincronizacion: los
identificadores son deterministas, de modo que no se duplican.

---

## Resumen de puertos

| Puerto | Quien escucha | Accesible desde |
|---|---|---|
| 80, 443 | nginx | internet |
| 3000 | recetas-api | solo `127.0.0.1` (por `HOST`) |
| 27017 | MongoDB de Hostinger, ahora solo de desarrollo | solo `127.0.0.1`, tras cerrar la regla del firewall |

La base de produccion es externa: la API sale hacia ella, no hay que abrir nada
en el VPS para eso.

## Lista de comprobacion del primer despliegue

- [ ] Node >= 22.22.3 en el VPS
- [ ] `.env` de produccion creado, con `chmod 600`
- [ ] IP publica del VPS autorizada en el proveedor de la base
- [ ] `TOKEN_ENCRYPTION_KEY` nueva y guardada en un gestor de contrasenas
- [ ] Los dos repositorios clonados en `api/` y `front/`
- [ ] `npm ci` y `npm run build` en los dos
- [ ] **`npm run indexes:sync` ejecutado**
- [ ] pm2 con una sola instancia, en modo `fork`, y `pm2 save`
- [ ] Los dos vhosts de nginx, con `try_files` en el del frontend
- [ ] Registros DNS resolviendo a la IP del VPS
- [ ] Certificados emitidos y `certbot renew --dry-run` sin errores
- [ ] URI de redireccion de produccion agregado en Google Cloud
- [ ] Aplicacion publicada en la pantalla de consentimiento de Google
- [ ] Cuenta de Google conectada y una sincronizacion manual correcta
- [ ] Puerto 27017 de Hostinger cerrado al exterior
- [ ] Respaldos comprobados con una restauracion de prueba
