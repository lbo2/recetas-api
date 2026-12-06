import { describe, expect, it } from 'vitest';
import {
  MealType,
  PreparationTaskType,
  TaskStatus,
} from '../../../common/enums/index.js';
import { DateTimeService } from '../../../common/services/date-time.service.js';
import { AppConfigService } from '../../../config/app-config.service.js';
import {
  CalendarEventBuilderService,
  mealEventId,
  taskEventId,
} from './calendar-event-builder.service.js';

const config = {
  timezone: 'America/Santiago',
  frontendUrl: 'http://localhost:4200',
} as AppConfigService;

const builder = new CalendarEventBuilderService(new DateTimeService(config), config);

/** Alfabeto que exige Google para los identificadores de evento. */
const GOOGLE_EVENT_ID = /^[a-v0-9]{5,1024}$/;

const meal = {
  id: '6b149825a13ecead5f7c4c1b',
  date: '2026-12-10',
  mealType: MealType.Lunch,
  startAt: new Date('2026-12-10T16:00:00.000Z'),
  durationMinutes: 60,
  servings: null,
  notes: null,
  recipe: {
    id: '6b149825a13ecead5f7c4c1a',
    name: 'Porotos granados',
    servings: 4,
    prepTimeMinutes: 30,
    cookTimeMinutes: 60,
  },
};

const task = {
  id: '6b149825a13ecead5f7c4c1c',
  name: 'Remojar los porotos',
  description: 'Cubrirlos con agua fria.',
  type: PreparationTaskType.Soak,
  scheduledAt: new Date('2026-12-09T23:00:00.000Z'),
  durationMinutes: 15,
  mealDate: '2026-12-10',
  mealType: MealType.Lunch,
  recipeName: 'Porotos granados',
  recipeId: '6b149825a13ecead5f7c4c1a',
  status: TaskStatus.Pending,
};

describe('identificadores de evento', () => {
  it('usan el alfabeto que acepta Google', () => {
    expect(mealEventId(meal.id)).toMatch(GOOGLE_EVENT_ID);
    expect(taskEventId(task.id)).toMatch(GOOGLE_EVENT_ID);
  });

  it('son deterministas: el mismo documento da siempre el mismo evento', () => {
    expect(mealEventId(meal.id)).toBe(mealEventId(meal.id));
    // Es lo que permite que un reintento actualice en lugar de duplicar.
    expect(mealEventId(meal.id)).toBe('meal6b149825a13ecead5f7c4c1b');
  });

  it('no se confunden entre comidas y tareas con el mismo identificador', () => {
    expect(mealEventId(meal.id)).not.toBe(taskEventId(meal.id));
  });
});

describe('evento de comida', () => {
  it('titula con el emoji y el tipo de comida', () => {
    expect(builder.buildMealEvent(meal).summary).toBe('🍽️ Almuerzo: Porotos granados');
  });

  it('usa el emoji de cada tipo de comida', () => {
    expect(builder.buildMealEvent({ ...meal, mealType: MealType.Breakfast }).summary).toContain('🥐');
    expect(builder.buildMealEvent({ ...meal, mealType: MealType.Dinner }).summary).toContain('🌙');
  });

  it('coloca el evento en la hora local con su zona', () => {
    const event = builder.buildMealEvent(meal);

    // 13:00 en Santiago, con el desplazamiento de diciembre.
    expect(event.start.dateTime).toBe('2026-12-10T13:00:00-03:00');
    expect(event.start.timeZone).toBe('America/Santiago');
  });

  it('aplica la duracion configurada', () => {
    expect(builder.buildMealEvent(meal).end.dateTime).toBe('2026-12-10T14:00:00-03:00');
    expect(builder.buildMealEvent({ ...meal, durationMinutes: 90 }).end.dateTime).toBe(
      '2026-12-10T14:30:00-03:00',
    );
  });

  it('describe la receta, las porciones y el tiempo', () => {
    const { description } = builder.buildMealEvent(meal);

    expect(description).toContain('Receta: Porotos granados');
    expect(description).toContain('Porciones: 4');
    expect(description).toContain('90 min');
  });

  it('prefiere las porciones de la comida sobre las de la receta', () => {
    expect(builder.buildMealEvent({ ...meal, servings: 8 }).description).toContain('Porciones: 8');
  });

  it('enlaza la receta en la aplicacion', () => {
    expect(builder.buildMealEvent(meal).description).toContain(
      'http://localhost:4200/recetas/6b149825a13ecead5f7c4c1a',
    );
  });

  it('menciona las tareas previas pendientes', () => {
    const event = builder.buildMealEvent({
      ...meal,
      tasks: [
        {
          name: 'Remojar los porotos',
          scheduledDate: '2026-12-09',
          scheduledTime: '20:00',
          status: TaskStatus.Pending,
        },
      ],
    });

    expect(event.description).toContain('Preparacion anticipada:');
    expect(event.description).toContain('Remojar los porotos: 2026-12-09 a las 20:00');
  });

  it('no menciona las tareas ya completadas', () => {
    const event = builder.buildMealEvent({
      ...meal,
      tasks: [
        {
          name: 'Remojar los porotos',
          scheduledDate: '2026-12-09',
          scheduledTime: '20:00',
          status: TaskStatus.Completed,
        },
      ],
    });

    expect(event.description).not.toContain('Preparacion anticipada:');
  });

  it('deja los recordatorios por defecto del calendario', () => {
    expect(builder.buildMealEvent(meal).reminders).toEqual({ useDefault: true });
  });

  it('marca el evento como propio de la aplicacion', () => {
    const { extendedProperties } = builder.buildMealEvent(meal);

    expect(extendedProperties.private).toMatchObject({
      app: 'recetas-app',
      entity: 'meal',
      entityId: meal.id,
    });
  });
});

describe('evento de tarea', () => {
  it('titula con el emoji del tipo de tarea', () => {
    expect(builder.buildTaskEvent(task).summary).toBe('🫘 Remojar los porotos');
    expect(
      builder.buildTaskEvent({ ...task, type: PreparationTaskType.Thaw, name: 'Descongelar el pollo' })
        .summary,
    ).toBe('🍗 Descongelar el pollo');
  });

  it('coloca el recordatorio en su hora local', () => {
    const event = builder.buildTaskEvent(task);

    expect(event.start.dateTime).toBe('2026-12-09T20:00:00-03:00');
    expect(event.end.dateTime).toBe('2026-12-09T20:15:00-03:00');
  });

  it('explica para que comida es', () => {
    const { description } = builder.buildTaskEvent(task);

    expect(description).toContain('para el almuerzo del 2026-12-10');
    expect(description).toContain('Receta: Porotos granados');
    expect(description).toContain('Cubrirlos con agua fria.');
  });

  it('avisa a la hora exacta en lugar de usar los recordatorios por defecto', () => {
    // La tarea es el recordatorio: avisar a su hora es el objetivo.
    expect(builder.buildTaskEvent(task).reminders).toEqual({
      useDefault: false,
      overrides: [{ method: 'popup', minutes: 0 }],
    });
  });
});
