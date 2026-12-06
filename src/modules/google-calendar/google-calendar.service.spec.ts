import { ConflictException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectionStatus } from '../../common/enums/index.js';
import { DateTimeService } from '../../common/services/date-time.service.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { GoogleCalendarService } from './google-calendar.service.js';
import { GoogleCalendarConnection } from './schemas/google-calendar-connection.schema.js';
import { GoogleOAuthService } from './services/google-oauth.service.js';
import { TokenCipherService } from './services/token-cipher.service.js';

const ZONE = 'America/Santiago';

function exec<T>(value: T) {
  return { exec: vi.fn().mockResolvedValue(value) };
}

/** Consulta con `.select()` para pedir los tokens cifrados. */
function selectChain<T>(value: T) {
  return { select: vi.fn().mockReturnValue(exec(value)) };
}

function connectionDoc(overrides: Record<string, unknown> = {}) {
  const doc: Record<string, unknown> = {
    _id: new Types.ObjectId(),
    googleEmail: 'persona@gmail.com',
    accessTokenEncrypted: 'cifrado:acceso',
    refreshTokenEncrypted: 'cifrado:refresco',
    accessTokenExpiresAt: new Date('2027-01-01T00:00:00.000Z'),
    calendarId: 'calendario-1',
    calendarSummary: 'Comidas',
    status: ConnectionStatus.Connected,
    autoSync: true,
    lastSyncAt: null,
    lastError: null,
    ...overrides,
  };
  doc.save = vi.fn().mockResolvedValue(doc);
  doc.set = vi.fn().mockImplementation((values: Record<string, unknown>) => {
    Object.assign(doc, values);
    return doc;
  });
  return doc;
}

describe('GoogleCalendarService', () => {
  let service: GoogleCalendarService;
  let connectionModel: Record<string, ReturnType<typeof vi.fn>>;
  let oauth: Record<string, unknown>;
  let cipher: Record<string, unknown>;
  let calendarList: { list: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    connectionModel = {
      findOne: vi.fn(),
      findOneAndUpdate: vi.fn(),
      updateOne: vi.fn().mockReturnValue(exec({})),
    };

    calendarList = { list: vi.fn() };

    oauth = {
      isConfigured: true,
      consumeState: vi.fn(),
      exchangeCode: vi.fn(),
      revoke: vi.fn().mockResolvedValue(undefined),
      buildAuthUrl: vi.fn().mockReturnValue({ url: 'https://accounts.google.com/...', state: 's' }),
      createAuthorizedClient: vi.fn().mockReturnValue({}),
    };

    cipher = {
      isConfigured: true,
      encrypt: vi.fn((value: string) => `cifrado:${value}`),
      decrypt: vi.fn((value: string) => value.replace('cifrado:', '')),
    };

    const config = {
      timezone: ZONE,
      defaultMealDurationMinutes: 60,
      defaultTaskDurationMinutes: 15,
      defaultMealTimes: { breakfast: '08:30', lunch: '13:00', dinner: '20:30' },
      google: { autoSync: true },
    } as unknown as AppConfigService;

    const moduleRef = await Test.createTestingModule({
      providers: [
        GoogleCalendarService,
        DateTimeService,
        { provide: AppConfigService, useValue: config },
        { provide: getModelToken(GoogleCalendarConnection.name), useValue: connectionModel },
        { provide: GoogleOAuthService, useValue: oauth },
        { provide: TokenCipherService, useValue: cipher },
      ],
    }).compile();

    service = moduleRef.get(GoogleCalendarService);

    // El cliente de la API de Google se sustituye por un doble.
    vi.spyOn(service, 'getCalendarClient').mockResolvedValue({
      api: { calendarList } as never,
      calendarId: 'calendario-1',
    });
  });

  describe('getStatus', () => {
    it('informa que no esta configurado si faltan credenciales en el servidor', async () => {
      (oauth as { isConfigured: boolean }).isConfigured = false;
      connectionModel.findOne.mockReturnValue(exec(null));

      await expect(service.getStatus()).resolves.toMatchObject({
        configured: false,
        status: ConnectionStatus.Disconnected,
      });
    });

    it('no incluye ningun token en el estado', async () => {
      connectionModel.findOne.mockReturnValue(exec(connectionDoc()));

      const status = await service.getStatus();

      expect(JSON.stringify(status)).not.toContain('cifrado');
      expect(status).not.toHaveProperty('accessTokenEncrypted');
      expect(status).not.toHaveProperty('refreshTokenEncrypted');
    });

    it('describe la conexion activa', async () => {
      connectionModel.findOne.mockReturnValue(exec(connectionDoc()));

      await expect(service.getStatus()).resolves.toMatchObject({
        configured: true,
        status: ConnectionStatus.Connected,
        googleEmail: 'persona@gmail.com',
        calendarSummary: 'Comidas',
        timezone: ZONE,
      });
    });
  });

  describe('completeConnection', () => {
    it('guarda los tokens cifrados', async () => {
      connectionModel.findOne.mockReturnValue(selectChain(null));
      connectionModel.findOneAndUpdate.mockReturnValue(exec(connectionDoc()));

      await service.completeConnection({
        accessToken: 'acceso-nuevo',
        refreshToken: 'refresco-nuevo',
        expiresAt: new Date('2027-01-01T00:00:00.000Z'),
        scope: 'calendar.events',
        email: 'persona@gmail.com',
      });

      const [, update] = connectionModel.findOneAndUpdate.mock.calls[0];
      expect(update.$set.accessTokenEncrypted).toBe('cifrado:acceso-nuevo');
      expect(update.$set.refreshTokenEncrypted).toBe('cifrado:refresco-nuevo');
      // El token en claro no debe aparecer en lo que se guarda.
      expect(JSON.stringify(update)).not.toContain('"acceso-nuevo"');
    });

    it('conserva el refresh token anterior si esta reconexion no trae uno', async () => {
      // Google lo entrega solo en la primera autorizacion. Sobreescribirlo con
      // null dejaria la cuenta sin posibilidad de renovar el acceso.
      connectionModel.findOne.mockReturnValue(
        selectChain(connectionDoc({ refreshTokenEncrypted: 'cifrado:refresco-viejo' })),
      );
      connectionModel.findOneAndUpdate.mockReturnValue(exec(connectionDoc()));

      await service.completeConnection({
        accessToken: 'acceso-nuevo',
        refreshToken: null,
        expiresAt: null,
        scope: null,
        email: null,
      });

      const [, update] = connectionModel.findOneAndUpdate.mock.calls[0];
      expect(update.$set.refreshTokenEncrypted).toBe('cifrado:refresco-viejo');
    });

    it('deja la conexion operativa y sin error', async () => {
      connectionModel.findOne.mockReturnValue(selectChain(null));
      connectionModel.findOneAndUpdate.mockReturnValue(exec(connectionDoc()));

      await service.completeConnection({
        accessToken: 'acceso',
        refreshToken: 'refresco',
        expiresAt: null,
        scope: null,
        email: null,
      });

      const [, update] = connectionModel.findOneAndUpdate.mock.calls[0];
      expect(update.$set).toMatchObject({ status: ConnectionStatus.Connected, lastError: null });
      // El calendario principal es el punto de partida; el usuario lo cambia.
      expect(update.$setOnInsert.calendarId).toBe('primary');
    });
  });

  describe('listCalendars', () => {
    it('descarta los calendarios en los que no se puede escribir', async () => {
      calendarList.list.mockResolvedValue({
        data: {
          items: [
            { id: 'propio', summary: 'Mio', accessRole: 'owner' },
            { id: 'escritura', summary: 'Compartido', accessRole: 'writer' },
            { id: 'lectura', summary: 'Ajeno', accessRole: 'reader' },
            { id: 'libre', summary: 'Publico', accessRole: 'freeBusyReader' },
          ],
        },
      });

      const calendars = await service.listCalendars();

      // Sin permiso de escritura no se podrian crear los eventos.
      expect(calendars.map((calendar) => calendar.id)).toEqual(['escritura', 'propio']);
    });

    it('pone el calendario principal primero', async () => {
      calendarList.list.mockResolvedValue({
        data: {
          items: [
            { id: 'otro', summary: 'Aaa', accessRole: 'owner' },
            { id: 'principal', summary: 'Zzz', accessRole: 'owner', primary: true },
          ],
        },
      });

      const calendars = await service.listCalendars();

      expect(calendars[0].id).toBe('principal');
    });
  });

  describe('selectCalendar', () => {
    it('rechaza un calendario que no esta en la lista', async () => {
      connectionModel.findOne.mockReturnValue(exec(connectionDoc()));
      calendarList.list.mockResolvedValue({ data: { items: [] } });

      await expect(service.selectCalendar('inexistente')).rejects.toThrow(NotFoundException);
    });

    it('guarda el calendario elegido con su nombre y zona', async () => {
      const doc = connectionDoc();
      connectionModel.findOne.mockReturnValue(exec(doc));
      calendarList.list.mockResolvedValue({
        data: {
          items: [
            { id: 'cocina', summary: 'Cocina', accessRole: 'owner', timeZone: 'America/Santiago' },
          ],
        },
      });

      await service.selectCalendar('cocina');

      expect(doc.calendarId).toBe('cocina');
      expect(doc.calendarSummary).toBe('Cocina');
      expect(doc.calendarTimeZone).toBe('America/Santiago');
    });

    it('exige una cuenta conectada', async () => {
      connectionModel.findOne.mockReturnValue(exec(null));

      await expect(service.selectCalendar('cocina')).rejects.toMatchObject({
        response: { code: 'GOOGLE_NOT_CONNECTED' },
      });
    });
  });

  describe('disconnect', () => {
    it('revoca el acceso en Google y borra las credenciales', async () => {
      const doc = connectionDoc();
      connectionModel.findOne.mockReturnValue(selectChain(doc));

      await service.disconnect();

      expect(oauth.revoke).toHaveBeenCalledWith('refresco');
      expect(doc.accessTokenEncrypted).toBeNull();
      expect(doc.refreshTokenEncrypted).toBeNull();
      expect(doc.status).toBe(ConnectionStatus.Disconnected);
    });

    it('no falla si no habia conexion', async () => {
      connectionModel.findOne.mockReturnValue(selectChain(null));

      await expect(service.disconnect()).resolves.toBeUndefined();
      expect(oauth.revoke).not.toHaveBeenCalled();
    });
  });

  describe('isAutoSyncEnabled', () => {
    it('es falso sin credenciales en el servidor', async () => {
      (oauth as { isConfigured: boolean }).isConfigured = false;

      await expect(service.isAutoSyncEnabled()).resolves.toBe(false);
    });

    it('es falso si la cuenta necesita volver a autorizarse', async () => {
      connectionModel.findOne.mockReturnValue(
        exec(connectionDoc({ status: ConnectionStatus.NeedsReauth })),
      );

      await expect(service.isAutoSyncEnabled()).resolves.toBe(false);
    });

    it('es falso si el usuario desactivo la sincronizacion automatica', async () => {
      connectionModel.findOne.mockReturnValue(exec(connectionDoc({ autoSync: false })));

      await expect(service.isAutoSyncEnabled()).resolves.toBe(false);
    });

    it('es verdadero con la conexion activa y la opcion puesta', async () => {
      connectionModel.findOne.mockReturnValue(exec(connectionDoc()));

      await expect(service.isAutoSyncEnabled()).resolves.toBe(true);
    });
  });

  describe('handleApiError', () => {
    it('marca la conexion para reautorizar cuando Google devuelve 401', async () => {
      await expect(
        service.handleApiError(Object.assign(new Error('no autorizado'), { code: 401 })),
      ).rejects.toMatchObject({ response: { code: 'GOOGLE_NEEDS_REAUTH' } });

      const [, update] = connectionModel.updateOne.mock.calls[0];
      expect(update.$set.status).toBe(ConnectionStatus.NeedsReauth);
    });

    it('reconoce invalid_grant, que es como se ve un acceso revocado', async () => {
      const error = Object.assign(new Error('fallo'), {
        response: { data: { error: 'invalid_grant', error_description: 'Token revocado' } },
      });

      await expect(service.handleApiError(error)).rejects.toThrow(ConflictException);

      const [, update] = connectionModel.updateOne.mock.calls[0];
      expect(update.$set.lastError).toBe('Token revocado');
    });

    it('deja pasar los errores que no son de autorizacion', async () => {
      await expect(
        service.handleApiError(Object.assign(new Error('cuota agotada'), { code: 429 })),
      ).resolves.toBeUndefined();

      expect(connectionModel.updateOne).not.toHaveBeenCalled();
    });
  });
});
