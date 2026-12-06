import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import type { Connection } from 'mongoose';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';

/**
 * Recorrido completo de la aplicacion por HTTP: ingrediente, receta con tarea
 * previa, asignacion a un dia, generacion del recordatorio, recalculo al mover
 * la comida, preservacion de lo ya completado y limpieza en cascada.
 *
 * Es lo que las pruebas unitarias no pueden demostrar: que los modulos estan
 * bien conectados entre si y con MongoDB.
 *
 * Corre contra la base aislada de `test/setup-e2e.ts`, que se borra al final.
 */
describe('Flujo principal (e2e)', () => {
  let app: INestApplication<App>;
  let connection: Connection;

  /** Jueves 10 de diciembre de 2026. La semana va del lunes 7 al domingo 13. */
  const MEAL_DATE = '2026-12-10';

  let ingredientId: string;
  let recipeId: string;
  let assignmentId: string;
  let taskId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    connection = app.get<Connection>(getConnectionToken());

    // Base limpia: estas pruebas se apoyan unas en otras.
    await connection.dropDatabase();

    /*
     * Borrar la base se lleva tambien los indices, y Mongoose los recrea en
     * segundo plano. Sin esperarlos, las reglas que dependen de un indice unico
     * (no duplicar un ingrediente, no repetir una comida) no se aplicarian
     * todavia y la prueba pasaria por un motivo equivocado.
     */
    await connection.syncIndexes();
  }, 30_000);

  afterAll(async () => {
    await connection?.dropDatabase();
    await app?.close();
  });

  const api = () => request(app.getHttpServer());

  it('crea un ingrediente en el catalogo', async () => {
    const response = await api()
      .post('/api/ingredients')
      .send({ name: 'Porotos granados', defaultUnit: 'g' })
      .expect(201);

    ingredientId = response.body.id;
    expect(response.body.name).toBe('Porotos granados');
  });

  it('rechaza el mismo ingrediente escrito de otra forma', async () => {
    const response = await api()
      .post('/api/ingredients')
      .send({ name: '  POROTOS  Granados ' })
      .expect(409);

    expect(response.body.code).toBe('INGREDIENT_DUPLICATE');
    // El cliente puede usar el existente en lugar de insistir.
    expect(response.body.meta.ingredientId).toBe(ingredientId);
  });

  it('crea una receta que referencia el ingrediente y tiene una tarea previa', async () => {
    const response = await api()
      .post('/api/recipes')
      .send({
        name: 'Porotos granados',
        category: 'legumes',
        servings: 4,
        prepTimeMinutes: 30,
        cookTimeMinutes: 60,
        ingredients: [{ ingredientId, quantity: 500, unit: 'g' }],
        instructions: ['Cocinar a fuego medio.'],
        preparationTasks: [
          {
            name: 'Remojar los porotos',
            anticipationAmount: 1,
            anticipationUnit: 'days',
            suggestedTime: '20:00',
            type: 'soak',
          },
        ],
      })
      .expect(201);

    recipeId = response.body.id;
    // El nombre del ingrediente llega resuelto desde el catalogo.
    expect(response.body.ingredients[0]).toMatchObject({
      ingredientId,
      name: 'Porotos granados',
      quantity: 500,
    });
  });

  it('rechaza una receta que referencia un ingrediente inexistente', async () => {
    const response = await api()
      .post('/api/recipes')
      .send({
        name: 'Receta invalida',
        category: 'other',
        servings: 1,
        prepTimeMinutes: 1,
        cookTimeMinutes: 1,
        ingredients: [{ ingredientId: '000000000000000000000999', quantity: 1, unit: 'g' }],
        instructions: [],
      })
      .expect(400);

    expect(response.body.code).toBe('INGREDIENT_NOT_FOUND');
  });

  it('impide eliminar el ingrediente mientras una receta lo use', async () => {
    const response = await api().delete(`/api/ingredients/${ingredientId}`).expect(409);

    expect(response.body.code).toBe('INGREDIENT_IN_USE');
  });

  it('asigna la receta a un dia y crea la planificacion de la semana', async () => {
    const response = await api()
      .post('/api/meal-assignments')
      .send({ recipeId, date: MEAL_DATE, mealType: 'lunch' })
      .expect(201);

    assignmentId = response.body.id;
    expect(response.body.startTime).toBe('13:00');
    // 13:00 en Santiago, en diciembre, son 16:00 UTC.
    expect(response.body.startAt).toBe('2026-12-10T16:00:00.000Z');
    expect(response.body.mealPlanId).toBeDefined();
  });

  it('genera el recordatorio el dia anterior a la hora sugerida', async () => {
    const response = await api()
      .get(`/api/preparation-tasks?mealAssignmentId=${assignmentId}`)
      .expect(200);

    expect(response.body.meta.total).toBe(1);

    const task = response.body.items[0];
    taskId = task.id;
    expect(task).toMatchObject({
      name: 'Remojar los porotos',
      scheduledDate: '2026-12-09',
      scheduledTime: '20:00',
      status: 'pending',
      mealDate: MEAL_DATE,
      recipeName: 'Porotos granados',
    });
  });

  it('rechaza asignar dos veces la misma receta al mismo dia y comida', async () => {
    const response = await api()
      .post('/api/meal-assignments')
      .send({ recipeId, date: MEAL_DATE, mealType: 'lunch' })
      .expect(409);

    expect(response.body.code).toBe('MEAL_ASSIGNMENT_DUPLICATE');
  });

  it('muestra en el tablero la comida y, el dia antes, su tarea', async () => {
    const response = await api().get(`/api/meal-plans/week?date=${MEAL_DATE}`).expect(200);

    expect(response.body.weekStartDate).toBe('2026-12-07');
    expect(response.body.days).toHaveLength(7);

    const findDay = (date: string) =>
      response.body.days.find((day: { date: string }) => day.date === date);

    const wednesday = findDay('2026-12-09');
    const thursday = findDay(MEAL_DATE);

    // La comida va el jueves; el remojo, el miercoles. Esa separacion es el
    // sentido del tablero: la tarea aparece el dia en que hay que hacerla.
    expect(thursday.assignments[0].recipe.name).toBe('Porotos granados');
    expect(thursday.assignments[0].pendingTaskCount).toBe(1);
    expect(thursday.tasks).toHaveLength(0);

    expect(wednesday.assignments).toHaveLength(0);
    expect(wednesday.tasks[0]).toMatchObject({
      name: 'Remojar los porotos',
      mealDate: MEAL_DATE,
    });
    expect(wednesday.pendingTaskCount).toBe(1);
  });

  it('recalcula el recordatorio al mover la comida de dia', async () => {
    await api().patch(`/api/meal-assignments/${assignmentId}`).send({ date: '2026-12-12' }).expect(200);

    const response = await api()
      .get(`/api/preparation-tasks?mealAssignmentId=${assignmentId}`)
      .expect(200);

    expect(response.body.items[0]).toMatchObject({
      scheduledDate: '2026-12-11',
      scheduledTime: '20:00',
    });
  });

  it('no vuelve a tocar un recordatorio que ya se completo', async () => {
    await api()
      .patch(`/api/preparation-tasks/${taskId}/status`)
      .send({ status: 'completed' })
      .expect(200);

    await api().patch(`/api/meal-assignments/${assignmentId}`).send({ date: '2026-12-14' }).expect(200);

    const response = await api().get(`/api/preparation-tasks/${taskId}`).expect(200);

    // La comida se movio al 14, pero la tarea completada conserva su fecha.
    expect(response.body).toMatchObject({ scheduledDate: '2026-12-11', status: 'completed' });
  });

  it('recalcular es idempotente', async () => {
    const first = await api()
      .post('/api/preparation-tasks/regenerate')
      .send({ mealAssignmentId: assignmentId })
      .expect(200);

    const second = await api()
      .post('/api/preparation-tasks/regenerate')
      .send({ mealAssignmentId: assignmentId })
      .expect(200);

    expect(first.body).toEqual(second.body);
    expect(second.body).toMatchObject({ created: 0, updated: 0, preserved: 1, removed: 0 });
  });

  it('copia la semana sin duplicar al repetirla', async () => {
    const week = await api().get('/api/meal-plans/week?date=2026-12-14').expect(200);
    const mealPlanId = week.body.mealPlanId;

    const first = await api()
      .post(`/api/meal-plans/${mealPlanId}/copy`)
      .send({ targetWeekStartDate: '2026-12-21' })
      .expect(200);
    expect(first.body.copied).toBe(1);

    const second = await api()
      .post(`/api/meal-plans/${mealPlanId}/copy`)
      .send({ targetWeekStartDate: '2026-12-21' })
      .expect(200);
    expect(second.body).toMatchObject({ copied: 0, skipped: 1 });
  });

  it('responde el panel de inicio con datos coherentes', async () => {
    const response = await api().get('/api/dashboard').expect(200);

    expect(response.body.counts).toMatchObject({ totalRecipes: 1, activeRecipes: 1 });
    expect(response.body.calendar.configured).toBe(false);
    expect(response.body.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('informa que Google Calendar no esta configurado', async () => {
    const response = await api().get('/api/google-calendar/auth').expect(503);

    expect(response.body.code).toBe('GOOGLE_NOT_CONFIGURED');
  });

  it('impide eliminar la receta mientras este planificada', async () => {
    const response = await api().delete(`/api/recipes/${recipeId}`).expect(409);

    expect(response.body.code).toBe('RECIPE_IN_USE');
  });

  it('al quitar la comida se eliminan sus tareas', async () => {
    await api().delete(`/api/meal-assignments/${assignmentId}`).expect(204);

    const response = await api()
      .get(`/api/preparation-tasks?mealAssignmentId=${assignmentId}`)
      .expect(200);

    expect(response.body.meta.total).toBe(0);
  });

  it('una vez libre, la receta y el ingrediente se pueden eliminar', async () => {
    // Queda la copia de la semana siguiente; se vacia esa planificacion.
    const copied = await api().get('/api/meal-plans/week?date=2026-12-21').expect(200);
    await api().delete(`/api/meal-plans/${copied.body.mealPlanId}`).expect(200);

    await api().delete(`/api/recipes/${recipeId}`).expect(204);
    await api().delete(`/api/ingredients/${ingredientId}`).expect(204);

    await api().get(`/api/recipes/${recipeId}`).expect(404);
  });
});
