import { Global, Module } from '@nestjs/common';
import { DateTimeService } from './services/date-time.service.js';

/**
 * Utilidades transversales. Es global porque practicamente todos los modulos de
 * dominio necesitan el calculo de fechas en la zona configurada.
 */
@Global()
@Module({
  providers: [DateTimeService],
  exports: [DateTimeService],
})
export class CommonModule {}
