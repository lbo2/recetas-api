import { ApiProperty } from '@nestjs/swagger';
import { IsMongoId } from 'class-validator';

/**
 * Une dos entradas del catalogo que resultaron ser el mismo ingrediente.
 *
 * Las recetas que referencian al ingrediente origen pasan a referenciar al
 * destino, y el origen se elimina. Hace falta porque el indice unico impide
 * crear duplicados, pero no evita que entren por caminos distintos: "Zapallo"
 * y "Zapallo camote" son nombres validos y diferentes.
 */
export class MergeIngredientsDto {
  @ApiProperty({ description: 'Ingrediente que se conserva.' })
  @IsMongoId()
  targetId!: string;
}
