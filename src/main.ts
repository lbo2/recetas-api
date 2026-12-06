import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import compression from 'compression';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { AppConfigService } from './config/app-config.service.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });

  const logger = app.get(Logger);
  app.useLogger(logger);
  app.flushLogs();

  const config = app.get(AppConfigService);

  app.use(helmet());
  app.use(compression());

  /*
   * Detras de un proxy inverso hay que declararlo para que Express lea
   * `X-Forwarded-For` y los logs registren la IP del cliente, no la del proxy.
   */
  if (config.trustProxyHops > 0) {
    app.getHttpAdapter().getInstance().set('trust proxy', config.trustProxyHops);
  }
  app.setGlobalPrefix(config.apiPrefix);
  app.enableCors({
    origin: config.corsOrigins,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    credentials: true,
  });
  app.enableShutdownHooks();

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );

  if (config.swaggerEnabled) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Recetas API')
        .setDescription(
          'Administracion de recetas, planificacion semanal de comidas, generacion ' +
            'automatica de tareas de preparacion y sincronizacion con Google Calendar.',
        )
        .setVersion('1.0')
        .build(),
    );
    SwaggerModule.setup(`${config.apiPrefix}/docs`, app, document, {
      swaggerOptions: { persistAuthorization: true, tagsSorter: 'alpha', operationsSorter: 'alpha' },
    });
  }

  await app.listen(config.port, config.host);

  logger.log(
    `recetas-api escuchando en http://${config.host}:${config.port}/${config.apiPrefix} ` +
      `(zona horaria ${config.timezone})`,
  );

  /*
   * Los indices unicos son lo que garantiza que no haya ingredientes
   * duplicados, comidas repetidas ni tareas generadas dos veces. Cuando no se
   * crean al arrancar, la aplicacion funciona igual pero pierde esas garantias
   * sin dar ningun error, de modo que conviene recordarlo en cada arranque.
   *
   * El aviso va aqui y no en el evento `connected` de la conexion, porque ese
   * evento puede llegar antes de que se registre el oyente.
   */
  if (!config.mongodbAutoIndex) {
    logger.warn(
      'Los indices no se crean al arrancar (MONGODB_AUTO_INDEX desactivado). ' +
        'Ejecuta "npm run indexes:sync" una vez por despliegue.',
    );
  }
}

await bootstrap();
