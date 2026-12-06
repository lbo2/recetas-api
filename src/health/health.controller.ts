import { Controller, Get } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Connection } from 'mongoose';
import { DateTimeService } from '../common/services/date-time.service.js';
import { AppConfigService } from '../config/app-config.service.js';

const MONGOOSE_STATES: Record<number, string> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly config: AppConfigService,
    private readonly dateTime: DateTimeService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Estado del servicio, la base de datos y la zona horaria activa.' })
  check(): {
    status: 'ok' | 'degraded';
    database: string;
    timezone: string;
    localTime: string;
    uptimeSeconds: number;
  } {
    const state = MONGOOSE_STATES[this.connection.readyState] ?? 'unknown';
    return {
      status: state === 'connected' ? 'ok' : 'degraded',
      database: state,
      timezone: this.config.timezone,
      localTime: this.dateTime.now().toISO() ?? '',
      uptimeSeconds: Math.round(process.uptime()),
    };
  }
}
