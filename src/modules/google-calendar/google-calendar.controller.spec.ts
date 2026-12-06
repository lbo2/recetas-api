import type { Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppConfigService } from '../../config/app-config.service.js';
import { GoogleCalendarController } from './google-calendar.controller.js';
import type { GoogleCalendarService } from './google-calendar.service.js';
import type { CalendarSyncService } from './services/calendar-sync.service.js';

/** Respuesta de Express reducida a lo que usa el callback. */
function responseStub() {
  const stub = {
    redirect: vi.fn(),
    status: vi.fn(() => stub),
    type: vi.fn(() => stub),
    send: vi.fn(),
  };

  return stub as unknown as Response & typeof stub;
}

function build(frontendUrl: string, googleCalendar: Partial<GoogleCalendarService> = {}) {
  const triggerBackgroundSync = vi.fn();
  const sync = { triggerBackgroundSync } as unknown as CalendarSyncService;

  const calendar = {
    consumeState: vi.fn(),
    exchangeCode: vi.fn().mockResolvedValue({ accessToken: 'token' }),
    completeConnection: vi.fn().mockResolvedValue({ googleEmail: 'yo@ejemplo.cl' }),
    ...googleCalendar,
  } as unknown as GoogleCalendarService;

  const controller = new GoogleCalendarController(calendar, sync, {
    frontendUrl,
  } as AppConfigService);

  return { controller, calendar, triggerBackgroundSync };
}

describe('GoogleCalendarController', () => {
  describe('callback', () => {
    let response: ReturnType<typeof responseStub>;

    beforeEach(() => {
      response = responseStub();
    });

    it('devuelve al usuario a configuracion con la cuenta conectada', async () => {
      const { controller, triggerBackgroundSync } = build('https://recetas.midominio.cl');

      await controller.callback(response, 'codigo', 'estado');

      expect(response.redirect).toHaveBeenCalledWith(
        'https://recetas.midominio.cl/configuracion?google=connected&email=yo%40ejemplo.cl',
      );
      expect(triggerBackgroundSync).toHaveBeenCalled();
    });

    it('devuelve google=denied cuando el usuario no autoriza', async () => {
      const { controller } = build('https://recetas.midominio.cl');

      await controller.callback(response, undefined, undefined, 'access_denied');

      expect(response.redirect).toHaveBeenCalledWith(
        'https://recetas.midominio.cl/configuracion?google=denied',
      );
    });

    it('devuelve google=error sin propagar el fallo del canje', async () => {
      const { controller } = build('https://recetas.midominio.cl', {
        exchangeCode: vi.fn().mockRejectedValue(new Error('invalid_grant')),
      } as Partial<GoogleCalendarService>);

      await controller.callback(response, 'codigo', 'estado');

      expect(response.redirect).toHaveBeenCalledWith(
        'https://recetas.midominio.cl/configuracion?google=error',
      );
    });

    /*
     * El callback es lo primero que ve el usuario tras autorizar en Google. Si
     * la vuelta lanza, la excepcion sale del controlador y el navegador recibe
     * un 500 que no dice nada: paso en produccion con un FRONTEND_URL sin
     * esquema. Aunque el arranque ya valida la variable, el callback tiene que
     * aguantar el valor malo y explicarlo.
     */
    it('no lanza un 500 si FRONTEND_URL no es una URL absoluta', async () => {
      const { controller } = build('recetas.midominio.cl');

      await expect(controller.callback(response, 'codigo', 'estado')).resolves.toBeUndefined();

      expect(response.redirect).not.toHaveBeenCalled();
      expect(response.send).toHaveBeenCalledWith(
        expect.stringContaining('La cuenta de Google quedo conectada correctamente'),
      );
    });
  });
});
