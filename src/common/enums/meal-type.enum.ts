/** Tipos de comida de una jornada. Los rotulos para el usuario viven en el frontend. */
export enum MealType {
  Breakfast = 'breakfast',
  Lunch = 'lunch',
  Dinner = 'dinner',
}

export const MEAL_TYPE_ORDER: readonly MealType[] = [
  MealType.Breakfast,
  MealType.Lunch,
  MealType.Dinner,
];
