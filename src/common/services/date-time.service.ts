import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import { AppConfigService } from '../../config/app-config.service.js';
import { AnticipationUnit } from '../enums/index.js';
import {
  addMinutes,
  calculateAnticipatedAt,
  endOfWeek,
  fromWallClock,
  IsoDate,
  nowInZone,
  startOfWeek,
  toCalendarDateTime,
  todayIsoDate,
  toWallClock,
  WallTime,
  weekDays,
} from '../utils/datetime.util.js';

/**
 * Envoltorio inyectable de las utilidades de fecha que fija la zona horaria
 * configurada (por defecto America/Santiago). Las funciones puras permanecen en
 * `datetime.util.ts` para poder probarlas con cualquier zona.
 */
@Injectable()
export class DateTimeService {
  constructor(private readonly config: AppConfigService) {}

  get zone(): string {
    return this.config.timezone;
  }

  now(): DateTime {
    return nowInZone(this.zone);
  }

  today(): IsoDate {
    return todayIsoDate(this.zone);
  }

  fromWallClock(date: IsoDate, time: WallTime): DateTime {
    return fromWallClock(date, time, this.zone);
  }

  toWallClock(instant: Date | DateTime): { date: IsoDate; time: WallTime } {
    return toWallClock(instant, this.zone);
  }

  startOfWeek(date: IsoDate): DateTime {
    return startOfWeek(date, this.zone);
  }

  endOfWeek(date: IsoDate): DateTime {
    return endOfWeek(date, this.zone);
  }

  weekDays(weekStart: IsoDate): IsoDate[] {
    return weekDays(weekStart, this.zone);
  }

  calculateAnticipatedAt(params: {
    mealAt: Date | DateTime;
    anticipationAmount: number;
    anticipationUnit: AnticipationUnit;
    suggestedTime?: WallTime | null;
  }): DateTime {
    return calculateAnticipatedAt({ ...params, zone: this.zone });
  }

  addMinutes(instant: Date | DateTime, minutes: number): DateTime {
    return addMinutes(instant, minutes, this.zone);
  }

  toCalendarDateTime(instant: Date | DateTime): string {
    return toCalendarDateTime(instant, this.zone);
  }

  toDate(instant: DateTime): Date {
    return instant.toUTC().toJSDate();
  }
}
