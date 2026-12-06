import { PartialType } from '@nestjs/swagger';
import { CreateIngredientDto } from './create-ingredient.dto.js';

/**
 * Renombrar recalcula el nombre normalizado. Si el nuevo nombre choca con otro
 * ingrediente existente se devuelve 409: para unirlos esta la operacion de
 * fusion, que traslada las referencias de las recetas.
 */
export class UpdateIngredientDto extends PartialType(CreateIngredientDto) {}
