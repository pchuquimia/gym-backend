import {
  chickenOptions,
  catalogMeasure,
  catalogOptions,
} from "./foodCatalog.js";
const cache = new Map();
const pending = new Map();
const portionCache = new Map();
const portionPending = new Map();
const CACHE_MS = 6 * 60 * 60 * 1000;
const error = (message, statusCode = 400, code = "INVALID_FOOD_QUERY") =>
  Object.assign(new Error(message), { statusCode, code });
const normalize = (text) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
const aliases = [
  ["carne de pollo", "chicken"],
  ["pollo a la naranja", "chicken orange"],
  ["pollo a la barbacoa", "chicken barbecue"],
  ["pollo al chipotle", "chicken chipotle"],
  ["muslo de pollo", "chicken thigh"],
  ["pierna de pollo", "chicken drumstick"],
  ["alitas de pollo", "chicken wing"],
  ["ala de pollo", "chicken wing"],
  ["filete de pollo", "chicken fillet"],
  ["pechuga de pollo", "chicken breast"],
  ["pechuga", "chicken breast"],
  ["arroz frito", "fried rice"],
  ["arroz integral", "brown rice"],
  ["arroz blanco", "white rice"],
  ["clara de huevo", "egg white"],
  ["claras de huevo", "egg white"],
  ["carne de cerdo", "pork"],
  ["carne de vaca", "beef"],
  ["carne de res", "beef"],
  ["carne molida de res", "ground beef"],
  ["carne molida", "ground beef"],
  ["carne asada", "roast beef"],
  ["bistec", "beef steak"],
  ["lomo de res", "beef tenderloin"],
  ["costillas de res", "beef shortribs"],
  ["carne", "beef"],
  ["res", "beef"],
  ["cerdo", "pork"],
  ["pescado", "fish"],
  ["pavo", "turkey"],
  ["yogur griego", "greek yogurt"],
  ["leche descremada", "skim milk"],
  ["leche entera", "whole milk"],
  ["leche", "milk"],
  ["yogur", "yogurt"],
  ["yogurt", "yogurt"],
  ["queso", "cheese"],
  ["mantequilla", "butter"],
  ["manzanas", "apple"],
  ["manzana", "apple"],
  ["pera", "pear"],
  ["uva", "grape"],
  ["sandia", "watermelon"],
  ["naranja", "orange"],
  ["fresa", "strawberry"],
  ["pina", "pineapple"],
  ["durazno", "peach"],
  ["tomate", "tomato"],
  ["zanahoria", "carrot"],
  ["lechuga", "lettuce"],
  ["pepino", "cucumber"],
  ["cebolla", "onion"],
  ["espinaca", "spinach"],
  ["frijoles", "beans"],
  ["garbanzos", "chickpeas"],
  ["maiz", "corn"],
  ["mani", "peanut"],
  ["almendra", "almond"],
  ["nueces", "walnuts"],
  ["fideos", "pasta"],
  ["cafe", "coffee"],
  ["azucar", "sugar"],
  ["miel", "honey"],
  ["agua", "water"],
  ["jamon", "ham"],
  ["aceite de oliva", "olive oil"],
  ["aceite", "oil"],
  ["chocolate", "chocolate"],
  ["pollo", "chicken"],
  ["arroz", "rice"],
  ["avena", "oats"],
  ["huevos revueltos", "scrambled egg"],
  ["huevos fritos", "fried egg"],
  ["huevos", "egg"],
  ["huevo", "egg"],
  ["papas fritas", "potato french fries"],
  ["papas", "potato"],
  ["papa", "potato"],
  ["patata", "potato"],
  ["platanos", "banana"],
  ["platano", "banana"],
  ["banana", "banana"],
  ["atun", "tuna"],
  ["salmon", "salmon"],
  ["brocoli", "broccoli"],
  ["lentejas", "lentils"],
  ["lenteja", "lentils"],
  ["quinua", "quinoa"],
  ["quinoa", "quinoa"],
  ["pan integral", "whole wheat bread"],
  ["pan blanco", "white bread"],
  ["pan frances", "french bread"],
  ["pan de centeno", "rye bread"],
  ["pan de avena", "oatmeal bread"],
  ["pan de molde", "bread"],
  ["panes", "bread"],
  ["pan", "bread"],

  ["aguacate", "avocado"],
  ["palta", "avocado"],
];
export const parseFoodQuantity = (input) => {
  if (typeof input !== "string" || input.length > 200)
    throw error("Escribe una cantidad en gramos y un alimento");
  const text = input.trim();
  const matches = [
    ...text.matchAll(
      /(\d+(?:[.,]\d+)?)\s*(kilogramos?|kilos?|kg|gramos?|grs?|g)\b/gi,
    ),
  ];
  if (matches.length !== 1)
    throw error(
      "Indica una sola cantidad, por ejemplo: 200 g de pechuga de pollo",
    );
  const match = matches[0];
  if (match.index > 0 && /[-\d.,]/.test(text[match.index - 1]))
    throw error("Cantidad inválida");
  const grams =
    Number(match[1].replace(",", ".")) *
    (/^(kilo|kg)/i.test(match[2]) ? 1000 : 1);
  if (!Number.isFinite(grams) || grams < 0.1 || grams > 5000)
    throw error("Usa una cantidad entre 0,1 y 5000 g");
  const food = text
    .replace(match[0], "")
    .trim()
    .replace(/^de\s+/i, "")
    .replace(/\s+de$/i, "")
    .trim();
  if (food.length < 2 || !/[a-záéíóúñ]/i.test(food))
    throw error("Agrega el nombre del alimento después de la cantidad");
  return { grams: Math.round(grams * 1000) / 1000, food };
};
export const translateFoodQuery = (food) => {
  let query = normalize(food);
  for (const [spanish, english] of aliases) {
    const pattern = new RegExp(`\\b${spanish}\\b`, "g");
    if (pattern.test(query)) {
      query = query.replace(pattern, english);
      break;
    }
  }
  for (const [spanish, english] of [
    ["revuelto", "scrambled"],
    ["duro", "hard-boiled"],
    ["tostado", "toasted"],
    ["asado", "roasted"],
    ["asada", "roasted"],
    ["guisado", "stewed"],
    ["guisada", "stewed"],
    ["molido", "ground"],
    ["empanizado", "breaded"],
    ["desmenuzado", "shredded"],
    ["a la plancha", "grilled"],
    ["a la parrilla", "grilled"],
    ["al horno", "roasted"],
    ["sin piel", "skinless"],
    ["con piel", "with skin"],
    ["sin hueso", "boneless"],
    ["crudo", "raw"],
    ["cruda", "raw"],
    ["cocido", "cooked"],
    ["cocida", "cooked"],
    ["hervido", "boiled"],
    ["hervida", "boiled"],
    ["frito", "fried"],
    ["frita", "fried"],
  ])
    query = query.replace(new RegExp(`\\b${spanish}\\b`, "g"), english);
  return query.replace(/\s+/g, " ").trim();
};
export const scaleNutrients = (per100g, grams) =>
  Object.fromEntries(
    ["calories", "protein", "carbs", "fat"].map((key) => [
      key,
      Math.round(per100g[key] * grams) / 100,
    ]),
  );
const nutrient = (food, ids, unit) => {
  for (const id of ids) {
    const item = (food.foodNutrients || []).find(
      (value) =>
        value.nutrientId === id &&
        String(value.unitName).toUpperCase() === unit,
    );
    if (item && Number.isFinite(item.value) && item.value >= 0)
      return item.value;
  }
  return null;
};
export const normalizeUsdaFood = (food) => {
  const per100g = {
    calories: nutrient(food, [1008, 2048, 2047], "KCAL"),
    protein: nutrient(food, [1003], "G"),
    carbs: nutrient(food, [1005], "G"),
    fat: nutrient(food, [1004], "G"),
  };
  if (
    !Number.isSafeInteger(food.fdcId) ||
    !food.description ||
    Object.values(per100g).some((value) => value == null)
  )
    return null;
  const description = String(food.description).slice(0, 300);
  const lower = description.toLowerCase();
  const preparation = /\braw\b|\buncooked\b/.test(lower)
    ? "Crudo"
    : /\bfried\b/.test(lower)
      ? "Frito"
      : /\broasted\b/.test(lower)
        ? "Asado"
        : /\bgrilled\b/.test(lower)
          ? "A la parrilla"
          : /\bboiled\b/.test(lower)
            ? "Hervido"
            : /\bcooked\b|\bstewed\b/.test(lower)
              ? "Cocido"
              : "Revisar preparación";
  return {
    foodId: String(food.fdcId),
    description,
    preparation,
    measures: (Array.isArray(food.foodMeasures) ? food.foodMeasures : [])
      .map((m) => catalogMeasure(m?.disseminationText, m?.gramWeight))
      .filter(Boolean),
    per100g,
    sourceUrl: `https://fdc.nal.usda.gov/food-details/${food.fdcId}/nutrients`,
  };
};
const findFoods = async (query, barcode = false) => {
  const cacheKey = barcode ? "gtin:" + query : query;
  const cached = cache.get(cacheKey);
  if (cached?.expiresAt > Date.now()) return cached.foods;
  if (pending.has(cacheKey)) return pending.get(cacheKey);
  const key =
    process.env.USDA_API_KEY ||
    (process.env.NODE_ENV !== "production" ? "DEMO_KEY" : "");
  if (!key)
    throw error(
      "La búsqueda nutricional aún no está habilitada. Puedes ingresar los valores manualmente",
      503,
      "FOOD_API_NOT_CONFIGURED",
    );
  const operation = (async () => {
    let response;
    try {
      response = await fetch(
        `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${encodeURIComponent(key)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query,
            dataType: barcode
              ? ["Branded"]
              : query === "chicken"
                ? ["Foundation", "Survey (FNDDS)"]
                : ["Foundation", "Survey (FNDDS)", "SR Legacy"],
            pageSize: barcode ? 40 : query.includes(" ") ? 80 : 200,
          }),
          signal: AbortSignal.timeout(10_000),
        },
      );
    } catch {
      throw error(
        "No se pudo consultar el catálogo nutricional. Inténtalo nuevamente",
        502,
        "FOOD_API_UNAVAILABLE",
      );
    }
    if (!response.ok)
      throw error(
        response.status === 429
          ? "El catálogo alcanzó su límite de consultas. Espera e inténtalo nuevamente"
          : "El catálogo nutricional no está disponible",
        response.status === 429 ? 429 : 502,
        "FOOD_API_UNAVAILABLE",
      );
    let data;
    try {
      data = await response.json();
    } catch {
      throw error(
        "Respuesta inválida del catálogo nutricional",
        502,
        "FOOD_API_UNAVAILABLE",
      );
    }
    const foods = (Array.isArray(data.foods) ? data.foods : [])
      .filter(
        (food) =>
          !barcode ||
          (food.gtinUpc &&
            String(food.gtinUpc).padStart(14, "0") === query.padStart(14, "0")),
      )
      .map(normalizeUsdaFood)
      .filter(Boolean)
      .sort((a, b) => {
        const penalty = (food) =>
          /breaded|lunchmeat|tenders|roll,|with sauce|deli|prepackaged|oscar mayer|sliced|honey glazed/.test(
            food.description.toLowerCase(),
          ) && !/breaded|lunchmeat|tenders|sauce|deli|sliced/.test(query)
            ? 10
            : 0;
        return penalty(a) - penalty(b);
      });
    cache.set(cacheKey, { foods, expiresAt: Date.now() + CACHE_MS });
    while (cache.size > 128) cache.delete(cache.keys().next().value);
    return foods;
  })().finally(() => pending.delete(cacheKey));
  pending.set(cacheKey, operation);
  return operation;
};
export const searchFoodNutrition = async (input) => {
  const barcode = /^(?:\d{8}|\d{12,14})$/.test(input);
  const { grams, food } = barcode
    ? { grams: 100, food: input }
    : parseFoodQuantity(input);
  const query = barcode ? food : translateFoodQuery(food);
  const foods = await findFoods(query, barcode);
  const chicken = /^chicken(?: |$)/.test(query)
    ? chickenOptions(foods, query)
    : [];
  const options = barcode
    ? foods
        .slice(0, 15)
        .map((item) => ({ food: item, name: item.description.slice(0, 120) }))
    : chicken.length
      ? chicken
      : catalogOptions(foods, query, food);
  return {
    grams,
    query,
    demo: !process.env.USDA_API_KEY,
    source: "USDA FoodData Central",
    attributionUrl: "https://fdc.nal.usda.gov/",
    foods: options.map(
      ({ food: { measures: _measures, ...item }, name, portion }) => ({
        ...item,
        name,
        ...(portion ? { suggestedPortion: portion } : {}),
        quantity: `${grams} g`,
        ...scaleNutrients(item.per100g, grams),
        nutritionSource: {
          provider: "usda",
          foodId: item.foodId,
          description: item.description,
          grams,
          per100g: item.per100g,
        },
      }),
    ),
  };
};
export const clearFoodNutritionCache = () => {
  cache.clear();
  pending.clear();
  portionCache.clear();
  portionPending.clear();
};

export const normalizeFoodPortions = (food) =>
  (Array.isArray(food?.foodPortions) ? food.foodPortions : []).flatMap(
    (portion, index) => {
      if (!portion) return [];
      if (!portion.amount && /^\d+$/.test(portion.modifier)) {
        const measure = catalogMeasure(
          portion.portionDescription,
          portion.gramWeight,
        );
        return measure ? [{ id: String(portion.id ?? index), ...measure }] : [];
      }
      const amount = Number(portion.amount);
      const gramWeight = Number(portion.gramWeight) / amount;
      const description = String(
        portion.modifier ||
          portion.portionDescription ||
          portion.measureUnit?.name ||
          "",
      )
        .replace(/^\d+(?:[.,]\d+)?\s+/, "")
        .trim();
      if (
        !description ||
        /^(undetermined|unknown)$/i.test(description) ||
        !Number.isFinite(amount) ||
        amount <= 0 ||
        !Number.isFinite(gramWeight) ||
        gramWeight < 0.1 ||
        gramWeight > 5000
      )
        return [];
      const label = description
        .replace(/\bextra large\b/gi, "extra grande")
        .replace(/\blarge\b/gi, "grande")
        .replace(/\bmedium\b/gi, "mediano")
        .replace(/\bsmall\b/gi, "pequeño")
        .replace(/\bjumbo\b/gi, "extra grande")
        .slice(0, 80);
      return [{ id: String(portion.id ?? index), label, gramWeight }];
    },
  );

export const getFoodPortions = async (foodId) => {
  if (!/^\d+$/.test(String(foodId))) throw error("Alimento inválido");
  const cached = portionCache.get(String(foodId));
  if (cached?.expiresAt > Date.now()) return cached.portions;
  if (portionPending.has(String(foodId)))
    return portionPending.get(String(foodId));
  const key =
    process.env.USDA_API_KEY ||
    (process.env.NODE_ENV !== "production" ? "DEMO_KEY" : "");
  if (!key)
    throw error(
      "El catálogo nutricional no está configurado",
      503,
      "FOOD_API_NOT_CONFIGURED",
    );
  const operation = (async () => {
    let response;
    try {
      response = await fetch(
        `https://api.nal.usda.gov/fdc/v1/food/${foodId}?api_key=${encodeURIComponent(key)}`,
        { signal: AbortSignal.timeout(10_000) },
      );
    } catch {
      throw error(
        "No se pudieron cargar las medidas del alimento",
        502,
        "FOOD_API_UNAVAILABLE",
      );
    }
    if (!response.ok)
      throw error(
        response.status === 429
          ? "El catálogo alcanzó su límite de consultas. Inténtalo más tarde"
          : "No se pudieron cargar las medidas del alimento",
        response.status === 429 ? 429 : 502,
        "FOOD_API_UNAVAILABLE",
      );
    let food;
    try {
      food = await response.json();
    } catch {
      throw error(
        "Respuesta inválida del catálogo nutricional",
        502,
        "FOOD_API_UNAVAILABLE",
      );
    }
    const portions = normalizeFoodPortions(food);
    portionCache.set(String(foodId), {
      portions,
      expiresAt: Date.now() + CACHE_MS,
    });
    while (portionCache.size > 128)
      portionCache.delete(portionCache.keys().next().value);
    return portions;
  })().finally(() => portionPending.delete(String(foodId)));
  portionPending.set(String(foodId), operation);
  return operation;
};
