import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';

/**
 * Prueba de extremo a extremo del arranque: valida la configuracion, la
 * conexion a MongoDB y el prefijo global.
 *
 * Corre contra la base aislada que fija `test/setup-e2e.ts`, no contra la real.
 * Requiere MongoDB levantado (`docker compose up -d` en esta carpeta).
 */
describe('Health (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  it('GET /api/health informa la conexion y la zona horaria', async () => {
    const response = await request(app.getHttpServer()).get('/api/health').expect(200);

    expect(response.body).toMatchObject({
      status: 'ok',
      database: 'connected',
      timezone: 'America/Santiago',
    });
  });

  it('devuelve 404 con el formato de error uniforme', async () => {
    const response = await request(app.getHttpServer()).get('/api/no-existe').expect(404);

    expect(response.body).toMatchObject({
      statusCode: 404,
      path: '/api/no-existe',
    });
    expect(response.body.timestamp).toBeDefined();
  });
});
