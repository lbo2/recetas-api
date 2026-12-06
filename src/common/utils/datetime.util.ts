import { DateTime } from 'luxon';
import { AnticipationUnit } from '../enums/index.js';

/** Fecha en formato ISO corto, sin hora ni zona: `YYYY-MM-DD`. */
export type IsoDate = string;

/** Hora local de pared en formato de 24 horas: `HH:mm`. */
export type WallTime = string;

/*
 * Los patrones se validan directamente donde el valor ya es `string`. No hay
 * predicados de tipo porque `IsoDate` y `WallTime` son alias de `string`:
 * negar un predicado `value is IsoDate` estrecharia el tipo a `never` sin
 * aportar nada.
 */
export const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const WALL_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Construye el instante correspondiente a una fecha y hora locales.
 *
 * Toda la aritmetica de fechas del sistema pasa por aqui: el dia calendario y la
 * hora de pared son el dato de negocio, y el instante UTC es una derivacion. Lo
 * contrario (guardar solo el instante y recalcular el dia) rompe en los cambios
 * de horario de verano.
 */
/*
 * `date` y `time` se reciben como `string` y no como `IsoDate`/`WallTime` a
 * proposito: esta funcion es la que valida el formato, de modo que declarar la
 * entrada como ya validada seria una promesa falsa. Los alias son solo
 * documentacion, no tipos distintos de `string`.
 */
export function fromWallClock(date: string, time: string, zone: string): DateTime {
  if (!ISO_DATE_PATTERN.test(date)) {
    throw new RangeError(`Fecha invalida: "${date}". Formato esperado YYYY-MM-DD.`);
  }
  if (!WALL_TIME_PATTERN.test(time)) {
    throw new RangeError(`Hora invalida: "${time}". Formato esperado HH:mm.`);
  }

  const result = DateTime.fromISO(`${date}T${time}`, { zone });
  if (!result.isValid) {
    throw new RangeError(`Fecha y hora invalidas para la zona ${zone}: ${date} ${time}.`);
  }
  return result;
}

/** Descompone un instante en el dia y la hora locales de la zona indicada. */
export function toWallClock(instant: Date | DateTime, zone: string): { date: IsoDate; time: WallTime } {
  const dt = instant instanceof Date ? DateTime.fromJSDate(instant, { zone }) : instant.setZone(zone);
  return { date: dt.toFormat('yyyy-MM-dd'), time: dt.toFormat('HH:mm') };
}

/** Lunes de la semana a la que pertenece `date`, a las 00:00 locales. */
export function startOfWeek(date: IsoDate, zone: string): DateTime {
  return fromWallClock(date, '00:00', zone).startOf('week', { useLocaleWeeks: false });
}

/** Domingo de la semana a la que pertenece `date`, a las 00:00 locales. */
export function endOfWeek(date: IsoDate, zone: string): DateTime {
  return startOfWeek(date, zone).plus({ days: 6 });
}

/** Los siete dias calendario de la semana que empieza en `weekStart`. */
export function weekDays(weekStart: IsoDate, zone: string): IsoDate[] {
  const monday = startOfWeek(weekStart, zone);
  return Array.from({ length: 7 }, (_, index) => monday.plus({ days: index }).toFormat('yyyy-MM-dd'));
}

export interface AnticipationInput {
  /** Instante en que se prepara o sirve la comida. */
  readonly mealAt: Date | DateTime;
  readonly anticipationAmount: number;
  readonly anticipationUnit: AnticipationUnit;
  /**
   * Hora sugerida para ejecutar la tarea. Solo aplica cuando la anticipacion se
   * expresa en dias: con horas o minutos el desplazamiento ya determina la hora.
   * Se recibe sin validar; el formato se comprueba aqui.
   */
  readonly suggestedTime?: string | null;
  readonly zone: string;
}

/**
 * Calcula cuando debe ejecutarse una tarea previa.
 *
 * - En dias, el desplazamiento es calendario (`minus({ days })` conserva la hora
 *   de pared) y luego se fija la hora sugerida. Restar 24 horas daria la hora
 *   equivocada en los cambios de horario de Chile.
 * - En horas o minutos, el desplazamiento es absoluto respecto de la comida.
 *
 * Si el resultado cae en una hora inexistente por el adelanto de reloj, Luxon la
 * normaliza al instante valido inmediatamente posterior.
 */
export function calculateAnticipatedAt(input: AnticipationInput): DateTime {
  const { mealAt, anticipationAmount, anticipationUnit, suggestedTime, zone } = input;

  if (!Number.isFinite(anticipationAmount) || anticipationAmount < 0) {
    throw new RangeError(`Anticipacion invalida: ${anticipationAmount}.`);
  }

  const base = mealAt instanceof Date ? DateTime.fromJSDate(mealAt, { zone }) : mealAt.setZone(zone);
  if (!base.isValid) {
    throw new RangeError(`Instante de comida invalido para la zona ${zone}.`);
  }

  if (anticipationUnit === AnticipationUnit.Days) {
    const shifted = base.minus({ days: anticipationAmount });
    if (!suggestedTime) return shifted;

    if (!WALL_TIME_PATTERN.test(suggestedTime)) {
      throw new RangeError(`Hora sugerida invalida: "${suggestedTime}".`);
    }
    const [hour, minute] = suggestedTime.split(':').map(Number);
    return shifted.set({ hour, minute, second: 0, millisecond: 0 });
  }

  const duration =
    anticipationUnit === AnticipationUnit.Hours
      ? { hours: anticipationAmount }
      : { minutes: anticipationAmount };

  return base.minus(duration);
}

/** Minutos de duracion expresados como instante final, para eventos de calendario. */
export function addMinutes(instant: Date | DateTime, minutes: number, zone: string): DateTime {
  const dt = instant instanceof Date ? DateTime.fromJSDate(instant, { zone }) : instant.setZone(zone);
  return dt.plus({ minutes });
}

/** Representacion `YYYY-MM-DDTHH:mm:ss±HH:mm` que exige la Google Calendar API. */
export function toCalendarDateTime(instant: Date | DateTime, zone: string): string {
  const dt = instant instanceof Date ? DateTime.fromJSDate(instant, { zone }) : instant.setZone(zone);
  return dt.toISO({ suppressMilliseconds: true, includeOffset: true }) as string;
}

export function nowInZone(zone: string): DateTime {
  return DateTime.now().setZone(zone);
}

export function todayIsoDate(zone: string): IsoDate {
  return nowInZone(zone).toFormat('yyyy-MM-dd');
}
