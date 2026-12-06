import { describe, expect, it } from 'vitest';
import { AnticipationUnit } from '../enums/index.js';
import {
  calculateAnticipatedAt,
  endOfWeek,
  fromWallClock,
  startOfWeek,
  toWallClock,
  weekDays,
} from './datetime.util.js';

const ZONE = 'America/Santiago';

/**
 * Chile cambia de horario el primer domingo de septiembre (adelanto, 00:00 pasa
 * a ser 01:00) y el primer domingo de abril (atraso). En 2026 esas fechas son
 * el 6 de septiembre y el 5 de abril.
 */
describe('calculateAnticipatedAt', () => {
  it('resta dias de calendario y aplica la hora sugerida', () => {
    const mealAt = fromWallClock('2026-12-10', '13:00', ZONE);

    const result = calculateAnticipatedAt({
      mealAt,
      anticipationAmount: 1,
      anticipationUnit: AnticipationUnit.Days,
      suggestedTime: '20:00',
      zone: ZONE,
    });

    expect(toWallClock(result, ZONE)).toEqual({ date: '2026-12-09', time: '20:00' });
  });

  it('conserva la hora de pared al cruzar el adelanto de horario de verano', () => {
    // El 6 de septiembre de 2026 el reloj se adelanta: ese dia tiene 23 horas.
    const mealAt = fromWallClock('2026-09-06', '13:00', ZONE);

    const result = calculateAnticipatedAt({
      mealAt,
      anticipationAmount: 1,
      anticipationUnit: AnticipationUnit.Days,
      zone: ZONE,
    });

    // Restar 24 horas habria dado las 12:00. La anticipacion en dias es
    // calendario, no una duracion absoluta.
    expect(toWallClock(result, ZONE)).toEqual({ date: '2026-09-05', time: '13:00' });
    expect(result.offset).toBe(-240);
  });

  it('conserva la hora de pared al cruzar el atraso de horario de verano', () => {
    const mealAt = fromWallClock('2026-04-05', '13:00', ZONE);

    const result = calculateAnticipatedAt({
      mealAt,
      anticipationAmount: 1,
      anticipationUnit: AnticipationUnit.Days,
      suggestedTime: '20:00',
      zone: ZONE,
    });

    expect(toWallClock(result, ZONE)).toEqual({ date: '2026-04-04', time: '20:00' });
    expect(result.offset).toBe(-180);
  });

  it('trata las horas como desplazamiento absoluto', () => {
    const mealAt = fromWallClock('2026-09-06', '13:00', ZONE);

    const result = calculateAnticipatedAt({
      mealAt,
      anticipationAmount: 24,
      anticipationUnit: AnticipationUnit.Hours,
      zone: ZONE,
    });

    // 24 horas antes de las 13:00 del dia del adelanto son las 12:00 del dia previo.
    expect(toWallClock(result, ZONE)).toEqual({ date: '2026-09-05', time: '12:00' });
  });

  it('ignora la hora sugerida cuando la anticipacion esta en minutos', () => {
    const mealAt = fromWallClock('2026-12-10', '13:00', ZONE);

    const result = calculateAnticipatedAt({
      mealAt,
      anticipationAmount: 90,
      anticipationUnit: AnticipationUnit.Minutes,
      suggestedTime: '08:00',
      zone: ZONE,
    });

    expect(toWallClock(result, ZONE)).toEqual({ date: '2026-12-10', time: '11:30' });
  });

  it('normaliza una hora local inexistente por el adelanto del reloj', () => {
    // Las 00:30 del 6 de septiembre de 2026 no existen en Chile.
    const mealAt = fromWallClock('2026-09-07', '00:30', ZONE);

    const result = calculateAnticipatedAt({
      mealAt,
      anticipationAmount: 1,
      anticipationUnit: AnticipationUnit.Days,
      suggestedTime: '00:30',
      zone: ZONE,
    });

    expect(toWallClock(result, ZONE)).toEqual({ date: '2026-09-06', time: '01:30' });
  });

  it('admite anticipacion de varios dias', () => {
    const mealAt = fromWallClock('2026-12-10', '13:00', ZONE);

    const result = calculateAnticipatedAt({
      mealAt,
      anticipationAmount: 3,
      anticipationUnit: AnticipationUnit.Days,
      suggestedTime: '09:15',
      zone: ZONE,
    });

    expect(toWallClock(result, ZONE)).toEqual({ date: '2026-12-07', time: '09:15' });
  });

  it('rechaza anticipaciones negativas', () => {
    const mealAt = fromWallClock('2026-12-10', '13:00', ZONE);

    expect(() =>
      calculateAnticipatedAt({
        mealAt,
        anticipationAmount: -1,
        anticipationUnit: AnticipationUnit.Days,
        zone: ZONE,
      }),
    ).toThrow(RangeError);
  });

  it('rechaza una hora sugerida mal formada', () => {
    const mealAt = fromWallClock('2026-12-10', '13:00', ZONE);

    expect(() =>
      calculateAnticipatedAt({
        mealAt,
        anticipationAmount: 1,
        anticipationUnit: AnticipationUnit.Days,
        suggestedTime: '25:00',
        zone: ZONE,
      }),
    ).toThrow(RangeError);
  });
});

describe('fromWallClock', () => {
  it('construye el instante UTC correcto segun la zona', () => {
    // En diciembre Chile esta en UTC-3.
    expect(fromWallClock('2026-12-10', '13:00', ZONE).toUTC().toISO()).toBe(
      '2026-12-10T16:00:00.000Z',
    );
    // En junio esta en UTC-4.
    expect(fromWallClock('2026-06-10', '13:00', ZONE).toUTC().toISO()).toBe(
      '2026-06-10T17:00:00.000Z',
    );
  });

  it('rechaza formatos invalidos', () => {
    expect(() => fromWallClock('10-12-2026', '13:00', ZONE)).toThrow(RangeError);
    expect(() => fromWallClock('2026-12-10', '13:60', ZONE)).toThrow(RangeError);
  });
});

describe('semanas', () => {
  it('toma el lunes como primer dia de la semana', () => {
    // El 10 de diciembre de 2026 es jueves.
    expect(startOfWeek('2026-12-10', ZONE).toFormat('yyyy-MM-dd')).toBe('2026-12-07');
    expect(endOfWeek('2026-12-10', ZONE).toFormat('yyyy-MM-dd')).toBe('2026-12-13');
  });

  it('un lunes es el inicio de su propia semana', () => {
    expect(startOfWeek('2026-12-07', ZONE).toFormat('yyyy-MM-dd')).toBe('2026-12-07');
  });

  it('un domingo pertenece a la semana que empezo el lunes anterior', () => {
    expect(startOfWeek('2026-12-13', ZONE).toFormat('yyyy-MM-dd')).toBe('2026-12-07');
  });

  it('enumera los siete dias de la semana', () => {
    expect(weekDays('2026-12-10', ZONE)).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ]);
  });
});
