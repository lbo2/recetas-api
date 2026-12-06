import { PartialType } from '@nestjs/swagger';
import { CreateRecipeDto } from './create-recipe.dto.js';

/**
 * Actualizacion parcial. Los arreglos (ingredientes, pasos, tareas previas) se
 * reemplazan completos cuando vienen en la solicitud: es la semantica que
 * espera el formulario del frontend y evita operaciones de mezcla ambiguas.
 */
export class UpdateRecipeDto extends PartialType(CreateRecipeDto) {}
