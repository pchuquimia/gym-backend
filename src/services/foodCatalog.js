// USDA Survey records use numeric modifiers. Only use measures with an
// explicit unit and weight, never infer a serving from the recipe name.
const units = new Map([
  ["medium or regular slice", "rebanada"],
  ["slice", "rebanada"],
  ["regular/thin slice", "rebanada fina"],
  ["thick slice", "rebanada gruesa"],
  ["slice, any size", "rebanada"],
  ["regular", "porción"],
  ["medium patty", "hamburguesa mediana"],
  ["egg", "huevo"],
  ["medium", "mediano"],
  ["cup, nfs", "taza"],
  ["tablespoon", "cucharada"],
  ["teaspoon", "cucharadita"],
  ["apple, any size", "manzana"],
  ["banana, any size", "plátano"],
  ["breast", "pechuga"],
  ["fillet", "filete"],
  ["thigh", "muslo"],
  ["wing, any size", "ala"],
  ["wing", "ala"],
  ["drumstick", "pierna"],
  ["cup", "taza"],
  ["cup, cooked", "taza cocida"],
  ["cup, cooked, diced", "taza en cubos"],
  ["patty", "hamburguesa"],
  ["nugget", "nugget"],
  ["medium slice", "rebanada mediana"],
  ["small or thin slice", "rebanada fina"],
  ["large or thick slice", "rebanada gruesa"],
  ["sandwich, any size", "sándwich"],
  ["drummette", "muslito de ala"],
  ["piece", "pieza"],
  ["strip", "tira"],
  ["tender", "tira"],
]);

export function catalogMeasure(text, weight) {
  const unit = String(text || "")
    .trim()
    .toLowerCase()
    .match(/^1 (.+)$/)?.[1];
  const label = units.get(unit);
  if (!label || !Number.isFinite(weight) || weight < 0.1 || weight > 5000)
    return null;
  return { label, gramWeight: weight };
}

const cuts = [
  ["breast", "Pechuga de pollo", "pechuga"],
  ["fillet", "Filete de pollo", "filete"],
  ["thigh", "Muslo de pollo", "muslo"],
  ["wing", "Ala de pollo", "ala"],
  ["drumstick", "Pierna de pollo", "pierna"],
  ["ground", "Pollo molido", "taza cocida"],
  ["nuggets", "Nuggets de pollo", "nugget"],
  ["leg", "Pierna de pollo", "pierna"],
];
const methods = [
  [/\bfried\b/, "frito"],
  [/rotisserie|roasted/, "asado"],
  [/sauteed/, "salteado"],
  [/stewed/, "guisado"],
  [/grilled/, "a la parrilla"],
  [/baked/, "al horno"],
  [/boiled/, "hervido"],
  [/breaded/, "empanizado"],
  [/\b(raw|uncooked)\b/, "crudo"],
  [/\bcooked\b/, "cocido"],
];
const recipes = new Map([
  ["orange chicken", "Pollo a la naranja"],
  ["chicken, shredded", "Pollo desmenuzado"],
  ["chicken, chipotle", "Pollo al chipotle"],
  ["chicken meatballs", "Albóndigas de pollo"],
  ["barbecue chicken", "Pollo a la barbacoa"],
  ["almond chicken", "Pollo con almendras"],
  ["sesame chicken", "Pollo con sésamo"],
  ["kung pao chicken", "Pollo kung pao"],
  ["stew, chicken", "Estofado de pollo"],
  ["empanada, chicken", "Empanada de pollo"],
  ["soup, chicken", "Sopa de pollo"],
]);
const preferred = [
  "Pechuga de pollo asada · sin piel",
  "Filete de pollo a la parrilla",
  "Ala de pollo frita · empanizada",
  "Pollo a la naranja",
  "Muslo de pollo asado · con piel",
  "Pechuga de pollo cruda · sin piel",
  "Pollo molido",
  "Pechuga de pollo guisada · sin piel",
  "Pierna de pollo asada · sin piel",
  "Pollo a la barbacoa",
  "Pechuga de pollo asada · con piel",
  "Ala de pollo asada",
  "Filete de pollo empanizado",
  "Muslo de pollo crudo · sin piel",
  "Pechuga de pollo salteada · sin piel",
];

function variant(item) {
  const text = item.description.toLowerCase();
  const recipe = recipes.get(text);
  if (recipe) return { name: recipe, unit: "taza" };
  if (
    !/^chicken[, ]/.test(text) ||
    /meatless|sandwich|frozen meal|additives|tenders|giblets|skin only|neck|liver|sausage|luncheon|spread|seasoning|roll,|canned|soup|broth|gravy|fat only/.test(
      text,
    )
  )
    return null;
  const cut = cuts.find(([key]) =>
    new RegExp("\\b" + key + "s?\\b").test(text),
  );
  if (
    !cut &&
    !/^chicken, (?:broilers or fryers, |roasting, |stewing, )?meat (?:and skin|only),/.test(
      text,
    )
  )
    return null;
  const [, base, unit] = cut || ["", "Pollo", "taza"];
  const feminine = /^(Pechuga|Ala|Pierna)/.test(base);
  const method = methods.find(([pattern]) => pattern.test(text))?.[1] || "";
  const suffix =
    feminine && !method.includes(" ") ? method.replace(/o$/, "a") : method;
  const skin = /skinless|skin not eaten|meat only/.test(text)
    ? "sin piel"
    : /skin eaten|meat and skin/.test(text)
      ? "con piel"
      : "";
  const extra = /with sauce/.test(text)
    ? "con salsa"
    : /coated|breaded/.test(text) &&
        !/coating not eaten/.test(text) &&
        method !== "empanizado"
      ? feminine
        ? "empanizada"
        : "empanizado"
      : "";
  const detail = [skin, extra].filter(Boolean).join(", ");
  return {
    name: [[base, suffix].filter(Boolean).join(" "), detail]
      .filter(Boolean)
      .join(" · "),
    unit,
  };
}

function matches(description, word) {
  if (word === "skinless")
    return /skinless|meat only|skin not eaten/.test(description);
  if (word === "roasted") return /rotisserie|roasted/.test(description);
  if (word === "cooked")
    return /\b(cooked|roasted|rotisserie|grilled|sauteed|stewed|baked|boiled)\b/.test(
      description,
    );
  if (word === "raw")
    return (
      /\b(raw|uncooked)\b/.test(description) && !/from raw/.test(description)
    );
  return description.includes(word);
}

export function chickenOptions(foods, query) {
  const results = new Map();
  for (const food of foods) {
    const description = food.description.toLowerCase();
    const option = variant(food);
    if (!option) continue;
    if (
      query !== "chicken" &&
      !query.split(" ").every((word) => matches(description, word))
    )
      continue;
    const { name, unit } = option;
    if (results.has(name)) continue;
    const portion = food.measures?.find((m) => m.label === unit);
    const rank = preferred.indexOf(name);
    results.set(name, {
      food,
      name,
      portion,
      rank: rank === -1 ? preferred.length : rank,
    });
  }
  return [...results.values()].sort((a, b) => a.rank - b.rank).slice(0, 15);
}

// Ranked vocabulary describes catalog records, never nutritional values.
const categories = {
  cheese: [
    "Queso",
    {
      cheddar: "cheddar",
      mozzarella: "mozzarella",
      parmesan: "parmesano",
      swiss: "suizo",
      cream: "crema",
      feta: "feta",
      gouda: "gouda",
      blue: "azul",
      provolone: "provolone",
      ricotta: "ricotta",
      cottage: "cottage",
      brie: "brie",
      edam: "edam",
    },
  ],
  yogurt: [
    "Yogur",
    {
      greek: "griego",
      plain: "natural",
      fruit: "con fruta",
      vanilla: "de vainilla",
      strawberry: "de fresa",
      chocolate: "de chocolate",
      frozen: "helado",
    },
  ],
  pasta: [
    "Pasta",
    {
      "whole-wheat": "integral",
      "whole wheat": "integral",
      fresh: "fresca",
      "gluten-free": "sin gluten",
      dry: "seca",
      cooked: "cocida",
      uncooked: "cruda",
    },
  ],
  bread: [
    "Pan",
    {
      white: "blanco",
      "whole wheat": "integral",
      "french or vienna": "francés o vienés",
      french: "francés",
      rye: "de centeno",
      multigrain: "multicereal",
      oatmeal: "de avena",
      pita: "pita",
      sourdough: "de masa madre",
      wheat: "de trigo",
      italian: "italiano",
      cheese: "de queso",
      barley: "de cebada",
      naan: "naan",
      potato: "de papa",
      raisin: "de pasas",
      rice: "de arroz",
      cinnamon: "de canela",
      onion: "de cebolla",
      fruit: "de frutas",
      black: "negro",
      pumpkin: "de calabaza",
      soy: "de soya",
      nut: "de nueces",
      zucchini: "de calabacín",
      egg: "de huevo",
    },
  ],
  beef: [
    "Carne de res",
    {
      ground: "Carne molida de res",
      cube: "Bistec de res ablandado",
      steak: "Bistec de res",
      roast: "Asado de res",
      shortribs: "Costillas de res",
      brisket: "Pecho de res",
      tenderloin: "Lomo de res",
      flank: "Falda de res",
      chuck: "Aguja de res",
      round: "Redondo de res",
      "stew meat": "Carne para guiso",
      "pot roast": "Carne de res a la olla",
      oxtails: "Cola de res",
      corned: "Carne de res en salmuera",
      curry: "Carne de res al curry",
      jerky: "Carne seca de res",
      sausage: "Salchicha de res",
      stroganoff: "Stroganoff de res",
      wellington: "Solomillo Wellington",
      "and broccoli": "Res con brócoli",
    },
  ],
  pork: [
    "Carne de cerdo",
    {
      ground: "Cerdo molido",
      ribs: "Costillas de cerdo",
      tenderloin: "Lomo de cerdo",
      roast: "Asado de cerdo",
      belly: "Panceta de cerdo",
      carnitas: "Carnitas de cerdo",
      sausage: "Salchicha de cerdo",
      chops: "Chuletas de cerdo",
    },
  ],
  rice: [
    "Arroz",
    {
      white: "blanco",
      brown: "integral",
      fried: "frito",
      black: "negro",
      wild: "silvestre",
      pilaf: "pilaf",
      sweet: "dulce",
      puffed: "inflado",
      "with raisins": "con pasas",
    },
  ],
  egg: [
    "Huevo",
    {
      whole: "entero",
      white: "Clara de huevo",
      "white only": "Clara de huevo",
      yolk: "Yema de huevo",
      "yolk only": "Yema de huevo",
      "omelet or scrambled egg": "Tortilla o huevo revuelto",
      benedict: "benedictino",
      deviled: "relleno",
      creamed: "a la crema",
    },
  ],
  milk: [
    "Leche",
    {
      whole: "entera",
      "fat free (skim)": "descremada",
      "reduced fat (2%)": "semidescremada",
      "low fat (1%)": "baja en grasa",
      "lactose free": "sin lactosa",
      evaporated: "evaporada",
      condensed: "condensada",
      chocolate: "con chocolate",
      dry: "en polvo",
      malted: "malteada",
      sheep: "de oveja",
    },
  ],
  oats: [
    "Avena",
    {
      "whole grain": "integral",
      puffed: "inflada",
      rolled: "en hojuelas",
      "steel cut": "cortada",
    },
  ],
  potato: [
    "Papa",
    {
      mashed: "Puré de papa",
      "french fries": "Papas fritas",
      scalloped: "gratinada",
      "home fries": "Papas salteadas",
      "hash brown": "Papa rallada frita",
    },
  ],
  banana: [
    "Plátano",
    {
      overripe: "muy maduro",
      "ripe and slightly ripe": "maduro",
      dehydrated: "deshidratado",
    },
  ],
  apple: [
    "Manzana",
    {
      candied: "caramelizada",
      juice: "Jugo de manzana",
      cider: "Sidra de manzana",
    },
  ],
};
const vocabulary = {
  "fried no added fat": "frito sin grasa añadida",
  "frozen mixture": "mezcla congelada",
  "with gravy": "con salsa",
  "fat added": "con grasa añadida",
  "cooked in fat": "en grasa",
  pickled: "en escabeche",
  omelet: "en tortilla",
  "with oil": "con aceite",
  "with butter": "con mantequilla",
  "with margarine": "con margarina",
  "with vegetables": "con verduras",
  "with bacon": "con tocino",
  "with meat": "con carne",
  "with nuts": "con nueces",
  "soft-boiled": "pasado por agua",
  poached: "escalfado",
  "hard boiled": "duro",
  puffed: "inflado",
  "in oil": "en aceite",
  "in water": "en agua",
  "drained solids": "escurrido",
  "with added salt": "con sal",
  "without added salt": "sin sal",
  "without peel": "sin cáscara",
  dehydrated: "deshidratado",
  "cooked with coconut milk": "con leche de coco",
  fresh: "fresco",
  plain: "natural",
  dry: "seco",
  salted: "con sal",
  unsalted: "sin sal",
  "whole milk": "de leche entera",
  greek: "griego",
  chocolate: "de chocolate",
  vanilla: "de vainilla",
  strawberry: "de fresa",
  whole: "entero",
  green: "verde",
  red: "rojo",
  yellow: "amarillo",
  black: "negro",
  white: "blanco",

  raw: "crudo",
  uncooked: "crudo",
  cooked: "cocido",
  boiled: "hervido",
  "boiled or poached": "hervido o escalfado",
  "hard-boiled": "duro",
  scrambled: "revuelto",
  grilled: "a la parrilla",
  fried: "frito",
  roasted: "asado",
  baked: "al horno",
  steamed: "al vapor",
  smoked: "ahumado",
  dried: "seco",
  toasted: "tostado",
  canned: "enlatado",
  frozen: "congelado",
  "fried with oil": "frito en aceite",
  "fried with butter": "frito en mantequilla",
  "fried with margarine": "frito en margarina",
  "made with butter": "con mantequilla",
  "made with margarine": "con margarina",
  "made with oil": "con aceite",
  "no added fat": "sin grasa añadida",
  "with cheese": "con queso",
  "with beef": "con res",
  "with shrimp": "con camarones",
  "with chicken": "con pollo",
  "with pork": "con cerdo",
  "with milk": "con leche",
  "with peas": "con arvejas",
  "with carrots": "con zanahoria",
  "with corn": "con maíz",
  "with salt": "con sal",
  "without salt": "sin sal",
  "with skin": "con piel",
  "without skin": "sin piel",
  "peel eaten": "con cáscara",
  "peel not eaten": "sin cáscara",
  "steel cut": "cortada",
  rolled: "en hojuelas",
  patty: "hamburguesa",
  sweetened: "con azúcar",
  unsweetened: "sin azúcar",
  "low fat": "bajo en grasa",
  nonfat: "sin grasa",
  "fat free (skim)": "descremada",
  "with sauce": "con salsa",
  "long-grain": "de grano largo",
  "medium-grain": "de grano medio",
  "short-grain": "de grano corto",
  glutinous: "glutinoso",
};
const commonUnits = [
  "unidad",
  "manzana",
  "plátano",
  "huevo",
  "rebanada",
  "filete",
  "pieza",
  "hamburguesa mediana",
  "porción",
  "taza",
  "taza cocida",
  "cucharada",
  "cucharadita",
  "mediano",
  "mediana",
];

function catalogVariant(description, query, term) {
  const text = description
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/whole-wheat/g, "whole wheat");
  const parts = text.split(/,\s*/);
  const words = query.split(" ");
  if (!words.every((word) => text.includes(word))) return null;
  const category = words.find((word) => Object.hasOwn(categories, word));
  const base = category || words[0];
  const main = parts[0].replace(/s$/, "");
  const direct =
    main === base ||
    parts[0] === base ||
    parts[0].startsWith(base + " ") ||
    (parts[0] === "fish" && parts[1] === base);
  if (!direct) return null;
  if (!category && words.length > 1) return null;
  if (text.includes("meatless") || text.includes("substitute")) return null;
  const [title, types] = categories[category] || [
    term[0].toUpperCase() + term.slice(1),
    {},
  ];
  const segments = [
    main === base || parts[0] === "fish"
      ? ""
      : parts[0].slice(base.length).trim(),
    ...parts.slice(1),
  ].filter(Boolean);
  if (parts[0] === "fish" && segments[0] === base) segments.shift();
  const first = segments[0];
  let type = first;
  if (category === "bread" && first === "whole grain white") return null;
  if (
    category === "beef" &&
    first === "steak" &&
    Object.hasOwn(types, segments[1])
  )
    type = segments[1];
  if (
    category === "beef" &&
    first === "ground" &&
    segments[1]?.startsWith("with ")
  )
    return null;
  if (category === "beef" && first === "ground" && segments[1] === "patty")
    type = "patty";
  if (
    category === "egg" &&
    (first === "grade a" || segments.includes("frozen mixture"))
  )
    return null;
  if (segments.includes("raw") && segments.includes("cooked")) return null;
  if (
    segments.some(
      (key) =>
        /^(with |made with |in |cooked with )/.test(key) &&
        !Object.hasOwn(vocabulary, key) &&
        !Object.hasOwn(types, key),
    )
  )
    return null;
  if (
    category === "rice" &&
    segments.some((s) =>
      /with gravy|with peas|with carrots|with corn/.test(s),
    ) &&
    !segments.includes("no added fat")
  )
    return null;
  if (category === "milk" && first === "canned") return null;

  if (category === "rice" && first === "fried" && segments.includes("meatless"))
    return null;
  if (
    category === "milk" &&
    ["human", "imitation", "buttermilk", "indian buffalo"].includes(first)
  )
    return null;
  const keys = Object.keys(types);
  const variant = Object.hasOwn(types, type) ? types[type] : null;
  const spanish =
    variant && /^[A-ZÁÉÍÓÚ]/.test(variant)
      ? variant
      : [title, variant].filter(Boolean).join(" ");
  const features = segments
    .filter((key) => key !== type || !variant)
    .map((key) => (Object.hasOwn(vocabulary, key) ? vocabulary[key] : null))
    .filter(Boolean);
  if (category === "beef" && type === "patty")
    return { name: "Hamburguesa de res", rank: 5 };
  if (
    !variant &&
    !features.length &&
    first &&
    first !== "nfs" &&
    !words.includes(first)
  )
    return null;
  if (
    first &&
    !variant &&
    !Object.hasOwn(vocabulary, first) &&
    !["nfs", "s", base, ...words].includes(first)
  )
    return null;
  const feminine =
    /^(Papa |Papa$|Leche|Manzana|Avena|Carne|Clara|Yema|Zanahoria|Quinua|Quinoa|Pasta|Sandía|Piña|Fresa|Naranja|Pechuga)/i.test(
      spanish,
    );
  const details = [...new Set(features)]
    .filter((f) => !spanish.toLowerCase().endsWith(" " + f))
    .map((f) => (feminine && !f.includes(" ") ? f.replace(/o$/, "a") : f));
  const name = [spanish, ...details.slice(0, 1)].join(" ").trim();
  const extra = details.slice(1, 3).join(", ");
  if (
    category === "rice" &&
    ["white", "brown"].includes(first) &&
    segments[1] === "cooked" &&
    details.length === 1
  )
    return { name, rank: first === "white" ? -2 : -1 };
  const priority =
    first === "raw"
      ? 0
      : variant
        ? keys.indexOf(type)
        : first === "nfs"
          ? 0
          : 2;
  const penalty = features.some((f) =>
    /seco|escabeche|con salsa|en grasa|con maíz|con arvejas|con zanahoria/.test(
      f,
    ),
  )
    ? 14
    : 0;
  return {
    name: extra ? name + " · " + extra : name,
    rank:
      priority +
      penalty +
      (details.length > 1 ? 6 : 0) +
      (segments.length > 1 ? 2 : 0),
  };
}

export function catalogOptions(foods, query, term) {
  const result = new Map();
  const other = [];
  for (const food of foods) {
    const option = catalogVariant(food.description, query, term);
    if (!option) {
      const original = food.description.replace(/\s+/g, " ").trim();
      if (
        query
          .split(" ")
          .every((word) => original.toLowerCase().includes(word)) &&
        !/meatless|infant|babyfood|baby toddler|human milk|milk, human/i.test(
          original,
        )
      )
        other.push({ food, name: original, rank: 100 });
      continue;
    }
    const portion = commonUnits
      .map((label) => food.measures.find((m) => m.label === label))
      .find(Boolean);
    const item = { food, ...option, portion };
    const previous = result.get(item.name);
    if (!previous || (!previous.portion && portion))
      result.set(item.name, item);
  }
  // Keep provider descriptions for varieties without a reliable translation.
  const choices = [...result.values()].sort((a, b) => a.rank - b.rank);
  if (choices.length < 4) {
    for (const item of other) {
      if (choices.length >= (result.size ? 5 : 15)) break;
      if (
        choices.some(
          (entry) =>
            entry.name.toLowerCase().slice(0, 120) ===
            item.name.toLowerCase().slice(0, 120),
        )
      )
        continue;
      choices.push(item);
    }
  }
  return choices
    .slice(0, 15)
    .map((item) => ({ ...item, name: item.name.slice(0, 120) }));
}
