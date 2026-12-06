import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import { isValidObjectId } from 'mongoose';

/** Valida que un parametro de ruta sea un ObjectId antes de llegar al servicio. */
@Injectable()
export class ParseObjectIdPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (!isValidObjectId(value)) {
      throw new BadRequestException({
        message: `El identificador "${value}" no es valido.`,
        code: 'INVALID_IDENTIFIER',
      });
    }
    return value;
  }
}
