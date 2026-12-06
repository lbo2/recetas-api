import { PartialType } from '@nestjs/swagger';
import { CreateMealAssignmentDto } from './create-meal-assignment.dto.js';

/**
 * Cambiar `date`, `startTime` o `recipeId` obliga a recalcular el instante de
 * la comida y, desde la etapa 4, sus tareas de preparacion.
 */
export class UpdateMealAssignmentDto extends PartialType(CreateMealAssignmentDto) {}
