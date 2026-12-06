import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiExcludeEndpoint,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { AppConfigService } from '../../config/app-config.service.js';
import {
  AutoSyncDto,
  ConnectionStatusDto,
  SelectCalendarDto,
  SyncReportDto,
  SyncRequestDto,
} from './dto/index.js';
import { AvailableCalendar, GoogleCalendarService } from './google-calendar.service.js';
import { CalendarSyncService } from './services/calendar-sync.service.js';

@ApiTags('google-calendar')
@Controller('google-calendar')
export class GoogleCalendarController {
  private readonly logger = new Logger(GoogleCalendarController.name);

  constructor(
    private readonly googleCalendar: GoogleCalendarService,
    private readonly sync: CalendarSyncService,
    private readonly config: AppConfigService,
  ) {}

  @Get('status')
  @ApiOperation({
    summary: 'Estado de la integracion con Google Calendar.',
    description:
      'Indica si el servidor esta configurado, si hay una cuenta conectada, en que calendario ' +
      'se sincroniza y cuando fue la ultima sincronizacion. Nunca incluye tokens.',
  })
  @ApiOkResponse({ type: ConnectionStatusDto })
  async status(): Promise<ConnectionStatusDto & { failures: Awaited<ReturnType<CalendarSyncService['countFailures']>> }> {
    const [status, failures] = await Promise.all([
      this.googleCalendar.getStatus(),
      this.sync.countFailures(),
    ]);

    // `status` es un objeto de datos, no una instancia con comportamiento.
    // oxlint-disable-next-line typescript/no-misused-spread
    return { ...status, failures };
  }

  @Get('auth')
  @ApiOperation({
    summary: 'URL de autorizacion para conectar una cuenta de Google.',
    description:
      'Devuelve la direccion a la que hay que enviar al usuario. El frontend la abre; Google ' +
      'lo devuelve al endpoint de callback.',
  })
  @ApiOkResponse({ schema: { properties: { url: { type: 'string' } } } })
  @ApiServiceUnavailableResponse({ description: 'El servidor no tiene credenciales de Google.' })
  auth(): { url: string } {
    return this.googleCalendar.buildAuthUrl();
  }

  // Lo invoca Google, no el frontend: queda fuera de la documentacion publica.
  @Get('callback')
  @ApiExcludeEndpoint()
  async callback(
    @Res() response: Response,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('error') error?: string,
  ): Promise<void> {
    const redirect = (params: Record<string, string>): void =>
      this.returnToSettings(response, params);

    if (error) {
      this.logger.warn(`El usuario no autorizo la conexion con Google: ${error}`);
      return redirect({ google: 'denied' });
    }

    if (!code) {
      return redirect({ google: 'error', reason: 'missing_code' });
    }

    try {
      this.googleCalendar.consumeState(state);
      const credentials = await this.googleCalendar.completeConnection(
        await this.googleCalendar.exchangeCode(code),
      );

      // Primera sincronizacion en cuanto queda conectado.
      this.sync.triggerBackgroundSync('conexion inicial');

      return redirect({
        google: 'connected',
        ...(credentials.googleEmail ? { email: credentials.googleEmail } : {}),
      });
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      this.logger.error(`Fallo la conexion con Google: ${message}`);
      return redirect({ google: 'error' });
    }
  }

  @Get('calendars')
  @ApiOperation({ summary: 'Calendarios de la cuenta en los que se puede escribir.' })
  @ApiOkResponse({ schema: { type: 'array', items: { type: 'object' } } })
  @ApiConflictResponse({ description: 'No hay cuenta conectada o la autorizacion caduco.' })
  async calendars(): Promise<AvailableCalendar[]> {
    return this.googleCalendar.listCalendars();
  }

  @Patch('calendar')
  @ApiOperation({
    summary: 'Selecciona el calendario de destino.',
    description:
      'Si ya habia eventos creados, se encola su borrado del calendario anterior y la ' +
      'siguiente sincronizacion los recrea en el nuevo, para no dejar duplicados.',
  })
  @ApiOkResponse({ type: ConnectionStatusDto })
  async selectCalendar(@Body() dto: SelectCalendarDto): Promise<ConnectionStatusDto> {
    const current = await this.googleCalendar.findConnection();
    const previousCalendarId = current?.calendarId ?? null;

    await this.googleCalendar.selectCalendar(dto.calendarId);

    if (previousCalendarId && previousCalendarId !== dto.calendarId) {
      const moved = await this.sync.handleCalendarChange(previousCalendarId);
      this.logger.log(
        `Calendario cambiado: ${moved} eventos se recrearan en ${dto.calendarId}`,
      );
      this.sync.triggerBackgroundSync('cambio de calendario');
    }

    return this.googleCalendar.getStatus();
  }

  @Patch('auto-sync')
  @ApiOperation({ summary: 'Activa o desactiva la sincronizacion automatica.' })
  @ApiOkResponse({ type: ConnectionStatusDto })
  async setAutoSync(@Body() dto: AutoSyncDto): Promise<ConnectionStatusDto> {
    await this.googleCalendar.setAutoSync(dto.autoSync);
    return this.googleCalendar.getStatus();
  }

  @Post('sync')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sincroniza ahora las comidas y las tareas con el calendario.',
    description:
      'Empuja todo lo que haya en la ventana de fechas, procesa los borrados pendientes y ' +
      'devuelve el detalle. La operacion es idempotente: repetirla no duplica eventos.',
  })
  @ApiOkResponse({ type: SyncReportDto })
  @ApiConflictResponse({ description: 'No hay cuenta conectada o la autorizacion caduco.' })
  async syncNow(@Body() dto: SyncRequestDto): Promise<SyncReportDto> {
    return this.sync.syncNow(dto);
  }

  @Delete('disconnect')
  @ApiOperation({
    summary: 'Desconecta la cuenta de Google.',
    description:
      'Revoca el acceso y borra los tokens. Los eventos ya creados se conservan en el ' +
      'calendario del usuario; lo que se olvida son sus identificadores, de modo que al ' +
      'reconectar se vuelven a tomar sin duplicarlos.',
  })
  @ApiOkResponse({ type: ConnectionStatusDto })
  async disconnect(): Promise<ConnectionStatusDto> {
    await this.googleCalendar.disconnect();
    await this.sync.clearLocalSyncState();
    await this.sync.discardPendingDeletions();

    return this.googleCalendar.getStatus();
  }

  /**
   * Devuelve al usuario a la pantalla de configuracion con el resultado.
   *
   * No puede lanzar. Es lo ultimo que ocurre en el callback, incluido el camino
   * de error, de modo que una excepcion aqui se convierte en un 500 en el
   * navegador del usuario y entierra la causa real: fue exactamente lo que paso
   * con un `FRONTEND_URL` sin esquema, que `new URL()` rechaza. El arranque ya
   * valida la variable; esto es la red de seguridad, y nombra el problema en
   * lugar de esconderlo.
   */
  private returnToSettings(response: Response, params: Record<string, string>): void {
    const query = new URLSearchParams(params).toString();

    try {
      const url = new URL('/configuracion', this.config.frontendUrl);
      url.search = query;
      response.redirect(url.toString());
    } catch {
      this.logger.error(
        `FRONTEND_URL no es una URL absoluta valida ("${this.config.frontendUrl}"): no se ` +
          'puede devolver al usuario a la interfaz. Corrigela en el .env del servidor; tiene ' +
          'que incluir el esquema, por ejemplo https://recetas.midominio.cl',
      );

      response
        .status(HttpStatus.OK)
        .type('text/plain; charset=utf-8')
        .send(
          params.google === 'connected'
            ? 'La cuenta de Google quedo conectada correctamente, pero el servidor no pudo ' +
                'devolverte a la aplicacion porque FRONTEND_URL esta mal configurada. Abre la ' +
                'pantalla de configuracion a mano: la conexion ya esta hecha.'
            : 'No se pudo completar la conexion con Google. Ademas, FRONTEND_URL esta mal ' +
                'configurada, por lo que el servidor no puede devolverte a la aplicacion.',
        );
    }
  }
}
