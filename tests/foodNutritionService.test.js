import { jest } from "@jest/globals";
import {
  parseFoodQuantity,
  translateFoodQuery,
  normalizeUsdaFood,
  searchFoodNutrition,
  clearFoodNutritionCache,
  normalizeFoodPortions,
  getFoodPortions,
} from "../src/services/foodNutritionService.js";
const fixture = {
  fdcId: 1234,
  description: "Chicken, breast, boneless, skinless, raw",
  foodNutrients: [
    { nutrientId: 1008, value: 120, unitName: "KCAL" },
    { nutrientId: 1003, value: 22.5, unitName: "G" },
    { nutrientId: 1004, value: 2.5, unitName: "G" },
    { nutrientId: 1005, value: 0, unitName: "G" },
  ],
};
const previousKey = process.env.USDA_API_KEY;
const previousEnv = process.env.NODE_ENV;
beforeEach(() => {
  clearFoodNutritionCache();
  process.env.USDA_API_KEY = "test-key";
});

test("normalizes provider portion weights per unit without assuming egg size", () => {
  expect(
    normalizeFoodPortions({
      foodPortions: [
        { id: 1, amount: 2, gramWeight: 120, modifier: "large" },
        { id: 2, amount: 0, gramWeight: 50, modifier: "medium" },
        { id: 3, amount: 1, gramWeight: -20, modifier: "small" },
      ],
    }),
  ).toEqual([{ id: "1", label: "grande", gramWeight: 60 }]);
  expect(normalizeFoodPortions({})).toEqual([]);
});

test("caches and shares portion lookups and handles provider limits", async () => {
  const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue({
    ok: true,
    json: async () => ({
      foodPortions: [{ id: 1, amount: 1, gramWeight: 50, modifier: "large" }],
    }),
  });
  const results = await Promise.all([
    getFoodPortions("1234"),
    getFoodPortions("1234"),
  ]);
  expect(results[0][0]).toMatchObject({ gramWeight: 50 });
  await getFoodPortions("1234");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  fetchMock.mockResolvedValue({ ok: false, status: 429 });
  await expect(getFoodPortions("2345")).rejects.toMatchObject({
    statusCode: 429,
  });
});
afterEach(() => {
  if (previousKey === undefined) delete process.env.USDA_API_KEY;
  else process.env.USDA_API_KEY = previousKey;
  if (previousEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = previousEnv;
});
test.each([
  "200g de pechuga de pollo",
  "200 gramos de pechuga de pollo",
  "pechuga de pollo 200 g",
  "0,2 kg de pechuga de pollo",
])("understands quantity and Spanish name in %s", (text) => {
  expect(parseFoodQuantity(text)).toEqual({
    grams: 200,
    food: "pechuga de pollo",
  });
  expect(translateFoodQuery(parseFoodQuantity(text).food)).toBe(
    "chicken breast",
  );
});
test.each([
  "-200g de pollo",
  "200g de pollo y 100g de arroz",
  "2 huevos",
  "200 g",
  "0g pollo",
])("rejects ambiguous or invalid portions: %s", (text) => {
  expect(() => parseFoodQuantity(text)).toThrow();
});
test("translates explicit preparation without inferring it", () => {
  expect(translateFoodQuery("pechuga de pollo cocida sin piel")).toBe(
    "chicken breast cooked skinless",
  );
  expect(translateFoodQuery("arroz integral crudo")).toBe("brown rice raw");
});
test("scales the real provider values by grams and reuses cached data for a new quantity", async () => {
  const fetchMock = jest
    .spyOn(global, "fetch")
    .mockResolvedValue({ ok: true, json: async () => ({ foods: [fixture] }) });
  const first = await searchFoodNutrition("200g de pechuga de pollo");
  expect(first.foods[0]).toMatchObject({
    calories: 240,
    protein: 45,
    carbs: 0,
    fat: 5,
    quantity: "200 g",
    nutritionSource: { grams: 200, foodId: "1234" },
  });
  const next = await searchFoodNutrition("150g de pechuga de pollo");
  expect(next.foods[0]).toMatchObject({
    calories: 180,
    protein: 33.75,
    fat: 3.75,
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
test("shows different bread varieties without adding the full description to the name", async () => {
  const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue({
    ok: true,
    json: async () => ({
      foods: [
        { ...fixture, description: "Bread, white, commercially prepared" },
        { ...fixture, fdcId: 1235, description: "Bread, whole-wheat, toasted" },
      ],
    }),
  });
  const result = await searchFoodNutrition("100 g de Pan");
  expect(JSON.parse(fetchMock.mock.calls[0][1].body).query).toBe("bread");
  expect(result.foods.map((item) => item.name)).toEqual([
    "Pan blanco",
    "Pan integral tostado",
  ]);
});
test("returns distinct cuts and preparations with their own USDA units and nutrients", async () => {
  const foods = [
    "Chicken spread",
    "Fat, chicken",
    "Chicken, meatless",
    "Chicken breast, rotisserie, skin not eaten",
    "Chicken breast, rotisserie, skin eaten",
    "Chicken breast, rotisserie, skin not eaten",
    "Chicken thigh, stewed, skin eaten",
    "Chicken wing, fried, coated, from raw",
    "Chicken breast, baked, skin not eaten",
    "Chicken, breast, boneless, skinless, raw",
  ].map((description, index) => ({
    ...fixture,
    description,
    fdcId: index + 1,
    foodMeasures:
      index === 3 ? [{ disseminationText: "1 breast", gramWeight: 120 }] : [],
  }));
  jest
    .spyOn(global, "fetch")
    .mockResolvedValue({ ok: true, json: async () => ({ foods }) });
  const result = await searchFoodNutrition("100 g de Pollo");
  expect(result.foods).toHaveLength(6);
  expect(result.foods[0]).toMatchObject({
    name: "Pechuga de pollo asada · sin piel",
    foodId: "4",
    quantity: "100 g",
    suggestedPortion: { label: "pechuga", gramWeight: 120 },
  });
  expect(result.foods.map((item) => item.name)).toEqual(
    expect.arrayContaining([
      "Pechuga de pollo al horno · sin piel",
      "Muslo de pollo guisado · con piel",
      "Ala de pollo frita · empanizada",
    ]),
  );
  const fried = await searchFoodNutrition("200 g de pollo frito");
  expect(fried.foods).toHaveLength(1);
  expect(fried.foods[0]).toMatchObject({
    calories: 240,
    quantity: "200 g",
    foodId: "8",
  });
  const raw = await searchFoodNutrition("100 g de pollo crudo");
  expect(raw.foods.map((item) => item.name)).toEqual([
    "Pechuga de pollo cruda · sin piel",
  ]);
  expect(
    normalizeFoodPortions({
      foodPortions: [
        { modifier: "61039", portionDescription: "1 breast", gramWeight: 120 },
      ],
    }),
  ).toEqual([{ id: "0", label: "pechuga", gramWeight: 120 }]);
});
test.each([
  [
    "carne",
    "beef",
    ["Beef, ground", "Beef, steak, tenderloin", "Beef, brisket"],
    ["Carne molida de res", "Lomo de res", "Pecho de res"],
  ],
  [
    "huevo",
    "egg",
    [
      "Egg, whole, boiled or poached",
      "Egg, whole, raw",
      "Egg, whole, fried with oil",
    ],
    [
      "Huevo entero hervido o escalfado",
      "Huevo entero crudo",
      "Huevo entero frito en aceite",
    ],
  ],
  [
    "arroz",
    "rice",
    [
      "Rice, white, cooked, NS as to fat",
      "Rice, brown, cooked, NS as to fat",
      "Rice, fried, with shrimp",
    ],
    [
      "Arroz blanco cocido",
      "Arroz integral cocido",
      "Arroz frito con camarones",
    ],
  ],
  [
    "leche",
    "milk",
    ["Milk, whole", "Milk, fat free (skim)", "Milk, lactose free, whole"],
    ["Leche entera", "Leche descremada", "Leche sin lactosa entera"],
  ],
  [
    "manzana",
    "apple",
    ["Apple, raw", "Apple, baked", "Apple, dried"],
    ["Manzana cruda", "Manzana al horno", "Manzana seca"],
  ],
  [
    "mango",
    "mango",
    ["Mango, raw", "Mango, frozen", "Mango, dried"],
    ["Mango crudo", "Mango congelado", "Mango seco"],
  ],
])(
  "uses the actual description and weights for %s",
  async (term, query, descriptions, expected) => {
    const foods = [...descriptions, descriptions[0]].map((description, i) => ({
      ...fixture,
      fdcId: i + 1,
      description,
      foodMeasures: [{ disseminationText: "1 cup", gramWeight: 125 + i }],
    }));
    jest
      .spyOn(global, "fetch")
      .mockResolvedValue({ ok: true, json: async () => ({ foods }) });
    const result = await searchFoodNutrition("200 g de " + term);
    expect(result.query).toBe(query);
    expect(result.foods.map((item) => item.name).sort()).toEqual(
      [...expected].sort(),
    );
    for (const item of result.foods) {
      expect(item.nutritionSource.description).toBe(
        descriptions[Number(item.foodId) - 1],
      );
      expect(item.suggestedPortion.gramWeight).toBe(124 + Number(item.foodId));
      expect(item.quantity).toBe("200 g");
    }
  },
);
test("shares concurrent provider queries", async () => {
  const fetchMock = jest
    .spyOn(global, "fetch")
    .mockResolvedValue({ ok: true, json: async () => ({ foods: [fixture] }) });
  await Promise.all([
    searchFoodNutrition("200g pollo"),
    searchFoodNutrition("100g pollo"),
  ]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
test("uses kcal-specific Atwater values and does not invent missing nutrients", () => {
  const atwater = {
    ...fixture,
    foodNutrients: fixture.foodNutrients
      .filter((n) => n.nutrientId !== 1008)
      .concat([
        { nutrientId: 2047, value: 110, unitName: "KCAL" },
        { nutrientId: 2048, value: 112, unitName: "KCAL" },
      ]),
  };
  expect(normalizeUsdaFood(atwater).per100g.calories).toBe(112);
  expect(normalizeUsdaFood({ ...fixture, foodNutrients: [] })).toBeNull();
  expect(
    normalizeUsdaFood({
      ...fixture,
      foodNutrients: fixture.foodNutrients.map((n) =>
        n.nutrientId === 1005 ? { ...n, value: -0.4 } : n,
      ),
    }),
  ).toBeNull();
});
test("requires a private API key in production and handles provider limits", async () => {
  delete process.env.USDA_API_KEY;
  process.env.NODE_ENV = "production";
  await expect(searchFoodNutrition("200g pollo")).rejects.toMatchObject({
    statusCode: 503,
    code: "FOOD_API_NOT_CONFIGURED",
  });
  process.env.USDA_API_KEY = "test-key";
  jest.spyOn(global, "fetch").mockResolvedValue({ ok: false, status: 429 });
  await expect(searchFoodNutrition("200g pollo")).rejects.toMatchObject({
    statusCode: 429,
  });
});
