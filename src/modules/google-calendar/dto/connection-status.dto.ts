import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ConnectionStatus } from '../../../common/enums/index.js';

/** Estado de la integracion. Nunca incluye tokens ni el client secret. */
export class ConnectionStatusDto {
  @ApiProperty({
    description:
      'Verdadero si el servidor tiene las credenciales de OAuth y la clave de cifrado. ' +
      'Si es falso, el usuario no puede conectar su cuenta hasta que se configure el servidor.',
  })
  configured!: boolean;

  @ApiProperty({ enum: ConnectionStatus })
  status!: ConnectionStatus;

  @ApiPropertyOptional({ nullable: true })
  googleEmail?: string | null;

  @ApiPropertyOptional({ nullable: true })
  calendarId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  calendarSummary?: string | null;

  @ApiProperty()
  autoSync!: boolean;

  @ApiPropertyOptional({ nullable: true })
  lastSyncAt?: Date | null;

  @ApiPropertyOptional({ nullable: true })
  lastError?: string | null;

  @ApiProperty({ example: 'America/Santiago' })
  timezone!: string;

  @ApiProperty({ description: 'Duracion por defecto de los eventos de comida, en minutos.' })
  mealDurationMinutes!: number;

  @ApiProperty({ description: 'Duracion de los eventos de tarea, en minutos.' })
  taskDurationMinutes!: number;

  @ApiProperty({
    description: 'Horas por defecto de cada tipo de comida, configuradas en el servidor.',
    example: { breakfast: '08:30', lunch: '13:00', dinner: '20:30' },
  })
  defaultMealTimes!: Record<'breakfast' | 'lunch' | 'dinner', string>;
}
