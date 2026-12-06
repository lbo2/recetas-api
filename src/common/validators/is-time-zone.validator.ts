import { registerDecorator, ValidationArguments, ValidationOptions } from 'class-validator';

/**
 * Valida que el valor sea una zona horaria IANA que esta plataforma reconozca.
 *
 * Se comprueba contra `Intl` en lugar de contra una lista propia: lo que
 * importa es que Luxon y el runtime puedan usarla para convertir fechas.
 */
export function IsTimeZone(validationOptions?: ValidationOptions): PropertyDecorator {
  return function (target: object, propertyName: string | symbol): void {
    registerDecorator({
      name: 'isTimeZone',
      target: target.constructor,
      propertyName: propertyName as string,
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          if (typeof value !== 'string' || value.trim().length === 0) return false;

          try {
            new Intl.DateTimeFormat('en-US', { timeZone: value });
            return true;
          } catch {
            return false;
          }
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} debe ser una zona horaria valida, por ejemplo America/Santiago.`;
        },
      },
    });
  };
}
