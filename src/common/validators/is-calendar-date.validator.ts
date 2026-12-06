import { registerDecorator, ValidationArguments, ValidationOptions } from 'class-validator';
import { DateTime } from 'luxon';
import { ISO_DATE_PATTERN } from '../utils/datetime.util.js';

/**
 * Valida un dia calendario en formato YYYY-MM-DD que ademas exista.
 *
 * La expresion regular sola no basta: "2026-02-31" tiene el formato correcto y
 * no es una fecha real.
 */
export function IsCalendarDate(validationOptions?: ValidationOptions): PropertyDecorator {
  return function (target: object, propertyName: string | symbol): void {
    registerDecorator({
      name: 'isCalendarDate',
      target: target.constructor,
      propertyName: propertyName as string,
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          if (typeof value !== 'string' || !ISO_DATE_PATTERN.test(value)) return false;
          return DateTime.fromISO(value, { zone: 'utc' }).isValid;
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} debe ser una fecha valida en formato YYYY-MM-DD.`;
        },
      },
    });
  };
}
