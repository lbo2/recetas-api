import { Body, Controller, Get, HttpCode, HttpStatus, Patch, Post } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ConfigurationService } from './configuration.service.js';
import {
  ConfigurationDto,
  ConfigurationUpdateResultDto,
  UpdateConfigurationDto,
} from './dto/index.js';

@ApiTags('configuration')
@Controller('configuration')
export class ConfigurationController {
  constructor(private readonly configuration: ConfigurationService) {}

  @Get()
  @ApiOperation({
    summary: 'Preferencias en uso y valores de partida del entorno.',
  })
  @ApiOkResponse({ type: ConfigurationDto })
  async get(): Promise<ConfigurationDto> {
    return this.configuration.get();
  }

  @Patch()
  @ApiOperation({
    summary: 'Actualiza las preferencias.',
    description:
      'Cambiar la zona horaria recalcula el instante de todas las comidas y vuelve a calcular ' +
      'las tareas pendientes, porque el dia y la hora de pared son el dato de negocio y el ' +
      'instante UTC una derivacion. Las tareas completadas o canceladas no se tocan.',
  })
  @ApiOkResponse({ type: ConfigurationUpdateResultDto })
  async update(@Body() dto: UpdateConfigurationDto): Promise<ConfigurationUpdateResultDto> {
    return this.configuration.update(dto);
  }

  @Post('reset')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Vuelve a los valores definidos en el archivo .env.' })
  @ApiOkResponse({ type: ConfigurationUpdateResultDto })
  async reset(): Promise<ConfigurationUpdateResultDto> {
    return this.configuration.resetToEnvironment();
  }
}
