# AGENTS.md

Guia para trabajar en `recetas-api`, el backend del sistema de recetas. El
contexto funcional esta en el README de este repositorio; la interfaz vive en un
repositorio aparte, `recetas-front`.

## Lo que hay que saber antes de tocar algo

**Instalar con npm 11.** `npm 10.9.8` falla al resolver el arbol de peers de
vitest 4 con `Cannot read properties of null (reading 'edgesOut')`. Usar
`npx npm@11 install` en esta carpeta.

**El proyecto es ESM.** Los imports relativos terminan en `.js`, no existe
`__dirname` (usar `import.meta.dirname`) y las pruebas corren en Vitest, de modo
que los dobles son `vi.fn()`, no `jest.fn()`.

**Mongoose es CommonJS.** Los tipos puros (`Connection`, `HydratedDocument`,
`QueryFilter`) no existen en tiempo de ejecucion: hay que importarlos con
`import type`, o el proceso falla al arrancar con
`does not provide an export named ...`.

**Mongoose 9 renombro `FilterQuery` a `QueryFilter`.**

**Los campos de referencia se declaran con `SchemaTypes.ObjectId`,** nunca con
`Types.ObjectId`. El segundo es la clase BSON de tiempo de ejecucion: Mongoose
no la reconoce como tipo de esquema, cae a `Mixed` y deja de convertir los
strings, con lo que una consulta por un identificador en texto devuelve cero
resultados **sin ningun error**. Hay una prueba que lo vigila:
`src/database/schema-types.spec.ts`.

**Las propiedades anulables necesitan el tipo explicito:**
`@Prop({ type: String, default: null })`. `@nestjs/mongoose` no puede inferir
`string | null` y aborta el arranque.

**El plugin de Swagger no se usa.** Solo se aplica en `nest build` y no en
`nest start --watch`, con lo que la documentacion diferia entre desarrollo y
produccion. Los esquemas y DTO se anotan a mano con `@ApiProperty`.

## Reglas de negocio que no se deben romper

**Zona horaria.** El dia calendario (`date`) y la hora de pared (`startTime`)
son el dato de negocio; el instante UTC (`startAt`, `scheduledAt`) es una
derivacion. Toda la aritmetica pasa por `DateTimeService` y la zona la decide la
configuracion, no el servidor. La anticipacion en dias es un desplazamiento de
calendario, no una resta de 24 horas: en los cambios de horario de Chile ambas
cosas difieren en una hora.

**Los indices unicos son parte de las reglas, no una optimizacion.** En
produccion `autoIndex` esta desactivado y se crean con `npm run indexes:sync`
(script en `src/scripts/sync-indexes.ts`). Si se agrega o cambia un indice, hay
que decirlo en el despliegue: sin el, la garantia que impone desaparece sin dar
ningun error.

**Idempotencia.** Tres operaciones tienen que poder repetirse sin efectos:

- La generacion de tareas, por el indice unico `(mealAssignmentId, templateId)`.
- La copia de una semana, por `(ownerId, date, mealType, recipeId)`.
- La sincronizacion con Google Calendar, por identificadores de evento
  deterministas derivados del `_id` del documento.

**Las tareas completadas o canceladas no se recalculan ni se vuelven a crear.**
De ellas solo se actualiza el vinculo con la semana cuando la comida se mueve,
porque ese campo lo usa el borrado en cascada.

**Los borrados de eventos de calendario se encolan,** no se envian a Google en
el momento: al eliminar el documento se perderia el identificador remoto.

**Nada de tokens en las respuestas.** Los de Google se guardan cifrados con
AES-256-GCM, con `select: false`, y el `toJSON` del esquema los elimina.

## Convenciones

- Los modulos de dominio viven en `src/modules/<nombre>/` con `controllers`,
  `services`, `dto/` y `schemas/` separados.
- Cuando dos modulos se necesitan mutuamente, el de abajo registra el **esquema**
  del otro con `MongooseModule.forFeature` en lugar de importar su servicio. Es
  lo que evita los ciclos de inyeccion; esta comentado en cada caso.
- Las entidades llevan `ownerId`. No hay autenticacion todavia: se usa
  `DEFAULT_OWNER_ID`, y los indices unicos ya lo incluyen para que agregar login
  no obligue a migrar datos.
- Las excepciones llevan un `code` estable y, si el cliente necesita reaccionar,
  datos en `meta`. El filtro global los propaga.
- Las pruebas unitarias van junto al codigo como `*.spec.ts`; las de extremo a
  extremo en `test/` y requieren MongoDB levantado.
- `npm run lint` debe quedar sin avisos. Si uno es un falso positivo, se silencia
  en el punto exacto y con el motivo escrito.

## Comandos

```bash
npx npm@11 install          # instalar dependencias
npm run start:dev           # desarrollo
npm test                    # pruebas unitarias
npm run test:e2e            # extremo a extremo (necesita MongoDB)
npm run test:cov            # cobertura
npm run lint                # oxlint con informacion de tipos
```

## Documentacion de NestJS

La version de NestJS de este proyecto es mas reciente que la que suelen conocer
los modelos. <https://docs.nestjs.com/llms.txt> indexa la documentacion, con una
pagina markdown por capitulo. En `.agents/skills` estan instaladas las skills
oficiales de NestJS, que recogen los errores habituales con recetas comprobadas.
