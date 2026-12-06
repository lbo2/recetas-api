import { Injectable } from '@nestjs/common';
import { SYNC_SOURCE } from '../../../common/constants.js';
import { MealType, PreparationTaskType, TaskStatus } from '../../../common/enums/index.js';
import { DateTimeService } from '../../../common/services/date-time.service.js';
import { AppConfigService } from '../../../config/app-config.service.js';

/** Datos de la comida que necesita el evento. */
export interface MealEventInput {
  id: string;
  date: string;
  mealType: MealType;
  startAt: Date;
  durationMinutes: number;
  servings?: number | null;
  notes?: string | null;
  recipe: {
    id: string;
    name: string;
    servings: number;
    prepTimeMinutes: number;
    cookTimeMinutes: number;
  };
  /** Tareas previas de la comida, para mencionarlas en la descripcion. */
  tasks?: { name: string; scheduledDate: string; scheduledTime: string; status: TaskStatus }[];
}

/** Datos de la tarea que necesita el evento. */
export interface TaskEventInput {
  id: string;
  name: string;
  description?: string | null;
  type: PreparationTaskType;
  scheduledAt: Date;
  durationMinutes: number;
  mealDate: string;
  mealType: MealType;
  recipeName: string;
  recipeId: string;
  status: TaskStatus;
}

export interface CalendarEventPayload {
  id: string;
  summary: string;
  description: string;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
  reminders: { useDefault: boolean; overrides?: { method: string; minutes: number }[] };
  extendedProperties: { private: Record<string, string> };
  source?: { title: string; url: string };
}

const MEAL_EMOJI: Record<MealType, string> = {
  [MealType.Breakfast]: '🥐',
  [MealType.Lunch]: '🍽️',
  [MealType.Dinner]: '🌙',
};

const MEAL_LABEL: Record<MealType, string> = {
  [MealType.Breakfast]: 'Desayuno',
  [MealType.Lunch]: 'Almuerzo',
  [MealType.Dinner]: 'Cena',
};

const TASK_EMOJI: Record<PreparationTaskType, string> = {
  [PreparationTaskType.Soak]: '🫘',
  [PreparationTaskType.Thaw]: '🍗',
  [PreparationTaskType.Marinate]: '🥣',
  [PreparationTaskType.Ferment]: '🥖',
  [PreparationTaskType.Shopping]: '🛒',
  [PreparationTaskType.Prep]: '🔪',
  [PreparationTaskType.Other]: '⏰',
};

/**
 * Identificadores de evento deterministas.
 *
 * Google acepta que el cliente fije el `id` del evento, siempre que use el
 * alfabeto base32hex (`a-v` y `0-9`). El hexadecimal de un ObjectId cumple esa
 * regla, de modo que cada comida y cada tarea tienen un identificador de evento
 * derivado del suyo.
 *
 * Esto es lo que hace la sincronizacion idempotente de verdad: aunque se
 * perdiera el `googleEventId` guardado, un reintento intentaria crear el mismo
 * identificador, Google responderia que ya existe y la operacion pasaria a ser
 * una actualizacion. No hay forma de duplicar el evento.
 */
export function mealEventId(assignmentId: string): string {
  return `meal${assignmentId.toLowerCase()}`;
}

export function taskEventId(taskId: string): string {
  return `task${taskId.toLowerCase()}`;
}

@Injectable()
export class CalendarEventBuilderService {
  constructor(
    private readonly dateTime: DateTimeService,
    private readonly config: AppConfigService,
  ) {}

  private get zone(): string {
    return this.dateTime.zone;
  }

  buildMealEvent(meal: MealEventInput): CalendarEventPayload {
    const label = MEAL_LABEL[meal.mealType];
    const end = this.dateTime.addMinutes(meal.startAt, meal.durationMinutes);

    const lines: string[] = [`Receta: ${meal.recipe.name}`];

    const servings = meal.servings ?? meal.recipe.servings;
    lines.push(`Porciones: ${servings}`);

    const totalTime = meal.recipe.prepTimeMinutes + meal.recipe.cookTimeMinutes;
    if (totalTime > 0) {
      lines.push(
        `Tiempo: ${totalTime} min ` +
          `(${meal.recipe.prepTimeMinutes} de preparacion, ${meal.recipe.cookTimeMinutes} de coccion)`,
      );
    }

    if (meal.notes) lines.push(`Nota: ${meal.notes}`);

    const pending = (meal.tasks ?? []).filter((task) => task.status === TaskStatus.Pending);
    if (pending.length > 0) {
      lines.push('', 'Preparacion anticipada:');
      for (const task of pending) {
        lines.push(`- ${task.name}: ${task.scheduledDate} a las ${task.scheduledTime}`);
      }
    }

    lines.push('', this.recipeUrl(meal.recipe.id));

    return {
      id: mealEventId(meal.id),
      summary: `${MEAL_EMOJI[meal.mealType]} ${label}: ${meal.recipe.name}`,
      description: lines.join('\n'),
      start: { dateTime: this.dateTime.toCalendarDateTime(meal.startAt), timeZone: this.zone },
      end: { dateTime: this.dateTime.toCalendarDateTime(end), timeZone: this.zone },
      // Las comidas usan los recordatorios que el usuario tenga configurados.
      reminders: { useDefault: true },
      extendedProperties: {
        private: {
          app: SYNC_SOURCE,
          entity: 'meal',
          entityId: meal.id,
          mealType: meal.mealType,
          recipeId: meal.recipe.id,
        },
      },
      source: { title: 'Mi cocina', url: this.recipeUrl(meal.recipe.id) },
    };
  }

  buildTaskEvent(task: TaskEventInput): CalendarEventPayload {
    const end = this.dateTime.addMinutes(task.scheduledAt, task.durationMinutes);
    const mealLabel = MEAL_LABEL[task.mealType].toLowerCase();

    const lines: string[] = [
      `Preparacion anticipada para el ${mealLabel} del ${task.mealDate}.`,
      `Receta: ${task.recipeName}`,
    ];

    if (task.description) lines.push('', task.description);
    lines.push('', this.recipeUrl(task.recipeId));

    return {
      id: taskEventId(task.id),
      summary: `${TASK_EMOJI[task.type]} ${task.name}`,
      description: lines.join('\n'),
      start: { dateTime: this.dateTime.toCalendarDateTime(task.scheduledAt), timeZone: this.zone },
      end: { dateTime: this.dateTime.toCalendarDateTime(end), timeZone: this.zone },
      /*
       * La tarea es el recordatorio en si: avisar a la hora exacta es el
       * objetivo, no un extra. Por eso no se dejan los recordatorios por
       * defecto del calendario, que podrian avisar con otra antelacion o no
       * avisar.
       */
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] },
      extendedProperties: {
        private: {
          app: SYNC_SOURCE,
          entity: 'task',
          entityId: task.id,
          taskType: task.type,
          recipeId: task.recipeId,
        },
      },
      source: { title: 'Mi cocina', url: this.recipeUrl(task.recipeId) },
    };
  }

  private recipeUrl(recipeId: string): string {
    return `${this.config.frontendUrl.replace(/\/+$/, '')}/recetas/${recipeId}`;
  }
}
