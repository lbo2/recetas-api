/**
 * Normaliza un nombre para poder compararlo e indexarlo.
 *
 * Pasa a minusculas, quita los acentos y colapsa los espacios. Es lo que hace
 * que "Cebolla", "cebolla" y "  CEBOLLA " sean el mismo ingrediente, y que el
 * indice unico impida crear duplicados que despues habria que fusionar a mano.
 *
 * La descomposicion Unicode (NFD) separa cada letra de su acento y luego se
 * descartan las marcas diacriticas, de modo que "zapallo camote" encuentra
 * tambien lo que se escribio como "Zapallo Camoté".
 */
export function normalizeName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Escapa los metacaracteres para buscar texto literal con expresiones regulares. */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Convierte a texto solo lo que tiene sentido recibir en una query string.
 *
 * Un cliente puede enviar `?search[a]=1`, que llega como objeto; convertirlo
 * con `String()` daria "[object Object]" y se filtraria por esa cadena. Aqui se
 * descarta y el filtro queda sin aplicar, que es el comportamiento razonable.
 */
export function toQueryText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}
