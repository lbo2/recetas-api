import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { DashboardService } from './dashboard.service.js';
import { DashboardDto } from './dto/dashboard.dto.js';

@ApiTags('dashboard')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  @ApiOperation({
    summary: 'Resumen para la pantalla de inicio.',
    description:
      'Comidas y tareas de hoy, proximas comidas, recordatorios pendientes y atrasados, ' +
      'resumen de la semana, contadores y estado de la conexion con Google Calendar.',
  })
  @ApiOkResponse({ type: DashboardDto })
  async get(): Promise<DashboardDto> {
    return this.dashboard.getDashboard();
  }
}
