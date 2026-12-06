import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class SelectCalendarDto {
  @ApiProperty({ example: 'primary' })
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  calendarId!: string;
}
