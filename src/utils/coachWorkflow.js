export const QUESTION_TYPES = [
  "short_text",
  "long_text",
  "number",
  "single_choice",
  "multiple_choice",
  "yes_no",
];

export const DEFAULT_INTAKE_VERSION = "default-v4";

export const DEFAULT_INTAKE_QUESTIONS = [
  {
    key: "specific_goal",
    label: "¿Qué resultados concretos quieres conseguir?",
    type: "multiple_choice",
    required: true,
    enabled: true,
    options: ["Ganar fuerza", "Ganar masa muscular", "Reducir grasa corporal", "Mejorar resistencia", "Moverme con más facilidad", "Crear el hábito de entrenar", "Otro objetivo"],
    detailPrompt: "Añade una meta concreta o el plazo que tienes en mente",
  },
  {
    key: "recent_training",
    label: "¿Qué tipo de entrenamiento has hecho en los últimos tres meses?",
    type: "multiple_choice",
    required: true,
    enabled: true,
    options: ["Fuerza con pesas", "Ejercicios con mi peso corporal", "Cardio", "Deportes", "Movilidad o clases dirigidas", "Otra actividad", "No he entrenado con regularidad"],
    detailPrompt: "Cuéntanos cuántos días entrenabas o cómo eran tus sesiones",
  },
  {
    key: "weekly_availability",
    label: "¿Cuántos días por semana puedes entrenar de forma constante?",
    type: "single_choice",
    required: true,
    enabled: true,
    options: ["1 día", "2 días", "3 días", "4 días", "5 días o más", "Aún no lo sé"],
  },
  {
    key: "session_duration",
    label: "¿Cuánto tiempo puedes dedicar a cada sesión?",
    type: "single_choice",
    required: true,
    enabled: true,
    options: [
      "30 minutos",
      "45 minutos",
      "60 minutos",
      "75 minutos",
      "90 minutos o más",
    ],
  },
  {
    key: "equipment",
    label: "¿Dónde tienes pensado entrenar?",
    type: "single_choice",
    required: true,
    enabled: true,
    options: ["En un gimnasio", "En casa", "Al aire libre", "En varios lugares", "Aún no lo sé"],
  },
  {
    key: "home_equipment",
    label: "¿Con qué puedes entrenar en casa?",
    type: "multiple_choice",
    required: true,
    enabled: true,
    options: ["Con mi peso corporal", "Mancuernas", "Bandas elásticas", "Otro equipo", "Aún no lo sé"],
  },
  {
    key: "injuries",
    label: "¿Tienes alguna lesión, dolor o limitación de movimiento?",
    type: "yes_no",
    required: true,
    enabled: true,
    options: [],
    detailPrompt: "¿Cuál es y qué movimientos te generan molestias?",
    detailRequired: true,
  },
  {
    key: "medical_conditions",
    label:
      "¿Tienes alguna condición médica que pueda afectar tu entrenamiento?",
    type: "yes_no",
    required: true,
    enabled: true,
    options: [],
    detailPrompt: "Indica cuál y si tienes autorización médica para entrenar.",
    detailRequired: true,
  },
  {
    key: "medications",
    label:
      "¿Tomas medicamentos que puedan influir en tu entrenamiento o recuperación?",
    type: "yes_no",
    required: true,
    enabled: true,
    options: [],
    detailPrompt: "Indica cuáles y qué consideraciones te dio tu médico.",
    detailRequired: true,
  },
  {
    key: "preferences",
    label: "¿Qué tipos de ejercicio disfrutas?",
    type: "multiple_choice",
    required: true,
    enabled: true,
    options: ["Pesas libres", "Máquinas", "Ejercicios con mi peso corporal", "Cardio", "Deportes", "Movilidad", "Otros ejercicios", "Sin preferencias"],
    detailPrompt: "Añade ejercicios que te gusten o que prefieras evitar",
  },
  {
    key: "recovery_quality",
    label: "¿Cómo calificarías actualmente tu descanso y recuperación?",
    type: "single_choice",
    required: true,
    enabled: true,
    options: [
      "1 · Muy mala",
      "2 · Mala",
      "3 · Regular",
      "4 · Buena",
      "5 · Muy buena",
    ],
  },
  {
    key: "stress_level",
    label: "¿Cómo calificarías tu nivel habitual de estrés?",
    type: "single_choice",
    required: true,
    enabled: true,
    options: [
      "1 · Muy bajo",
      "2 · Bajo",
      "3 · Moderado",
      "4 · Alto",
      "5 · Muy alto",
    ],
  },
  {
    key: "daily_activity",
    label: "¿Cómo es tu actividad diaria fuera del entrenamiento?",
    type: "single_choice",
    required: true,
    enabled: true,
    options: ["Sedentaria", "Ligera", "Moderada", "Alta"],
  },
];

const LEGACY_DEFAULT_INTAKE_QUESTIONS = [
  [
    "medical_conditions",
    "¿Tienes alguna condición médica que tu coach deba conocer?",
    "long_text",
    true,
  ],
  [
    "medications",
    "¿Tomas medicamentos que puedan influir en tu entrenamiento?",
    "long_text",
    false,
  ],
  [
    "injuries",
    "¿Tienes lesiones, dolor o movimientos que debamos evitar?",
    "long_text",
    true,
  ],
  [
    "equipment",
    "¿Dónde entrenarás y qué equipamiento tienes disponible?",
    "long_text",
    true,
  ],
  [
    "preferences",
    "¿Qué ejercicios disfrutas o prefieres evitar?",
    "long_text",
    false,
  ],
];

const isLegacyDefaultIntake = (value) =>
  Array.isArray(value) &&
  value.length === LEGACY_DEFAULT_INTAKE_QUESTIONS.length &&
  LEGACY_DEFAULT_INTAKE_QUESTIONS.every(
    ([key, label, type, required], index) =>
      value[index]?.key === key &&
      value[index]?.label === label &&
      value[index]?.type === type &&
      Boolean(value[index]?.required) === required,
  );

export const DEFAULT_FOLLOW_UP = {
  checkIn: { enabled: true, cadence: "workout_days", weekdays: [] },
  weight: {
    enabled: true,
    intervalWeeks: 1,
    frequencyInterval: 1,
    frequencyUnit: "week",
    weekday: 1,
    required: true,
  },
  photos: {
    enabled: true,
    intervalWeeks: 4,
    frequencyInterval: 4,
    frequencyUnit: "week",
    views: ["front", "side", "back"],
    required: false,
  },
  measurements: {
    enabled: true,
    intervalWeeks: 4,
    frequencyInterval: 4,
    frequencyUnit: "week",
    fields: ["waist", "chest", "hips"],
    required: false,
  },
  review: { enabled: true, intervalWeeks: 4, leadDays: 2 },
  finalEvaluation: { enabled: true },
};

const bool = (value, fallback) =>
  typeof value === "boolean" ? value : fallback;
const boundedInt = (value, fallback, min, max) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
};
const uniqueStrings = (value, allowed = null) => [
  ...new Set(
    (Array.isArray(value) ? value : [])
      .map((item) => String(item || "").trim())
      .filter((item) => item && (!allowed || allowed.has(item))),
  ),
];
const uniqueStringsOrFallback = (value, allowed, fallback) => {
  const normalized = uniqueStrings(value, allowed);
  return normalized.length ? normalized : [...fallback];
};

const defaultTrainingLocation = DEFAULT_INTAKE_QUESTIONS.find(
  (question) => question.key === "equipment",
);
const oldEquipmentLabels = new Set([
  "¿Dónde entrenarás y qué equipamiento tendrás disponible?",
  "¿Dónde entrenarás y qué equipamiento tienes disponible?",
]);

const defaultWeeklyAvailability = DEFAULT_INTAKE_QUESTIONS.find(
  (question) => question.key === "weekly_availability",
);
const homeEquipmentQuestion = DEFAULT_INTAKE_QUESTIONS.find(
  (question) => question.key === "home_equipment",
);
const homeEquipmentCondition = { key: "equipment", value: "En casa", anyOf: ["En casa", "En varios lugares"] };
const exclusiveIntakeOptions = ["No he entrenado con regularidad", "Sin preferencias", "Aún no lo sé"];
const previousOpenQuestions = {
  specific_goal: ["long_text", "¿Qué resultado concreto te gustaría conseguir y en cuánto tiempo?"],
  recent_training: ["yes_no", "¿Has entrenado de manera constante durante los últimos tres meses?"],
  preferences: ["long_text", "¿Qué ejercicios disfrutas o prefieres evitar?"],
};

export const intakeFrequencyValue = (value) => {
  if (value === "Todos los días") return 7;
  const count = /^([1-7]) días?(?: o más)?$/i.exec(String(value || ""));
  return count ? Number(count[1]) : undefined;
};

export const normalizeIntakeQuestions = (value) => {
  const source = isLegacyDefaultIntake(value)
    ? DEFAULT_INTAKE_QUESTIONS
    : Array.isArray(value)
      ? value
      : DEFAULT_INTAKE_QUESTIONS;
  const hasHomeEquipment = source.some((question) => question?.key === "home_equipment");
  const questions = source.flatMap((question) =>
    !hasHomeEquipment && source.length < 30 &&
    question?.key === "equipment" && question.type === "long_text" &&
    oldEquipmentLabels.has(question.label)
      ? [question, homeEquipmentQuestion]
      : [question],
  );
  return questions
    .slice(0, 30)
    .map((storedQuestion, index) => {
      let question =
        storedQuestion?.key === "equipment" &&
        storedQuestion.type === "long_text" &&
        oldEquipmentLabels.has(storedQuestion.label)
          ? {
              ...storedQuestion,
              label: defaultTrainingLocation.label,
              type: defaultTrainingLocation.type,
              options: defaultTrainingLocation.options,
            }
          : storedQuestion;
      if (
        question?.key === "weekly_availability" &&
        question.type === "long_text" &&
        question.label === "¿Qué días y horarios puedes reservar realmente para entrenar?"
      ) {
        question = {
          ...question,
          label: defaultWeeklyAvailability.label,
          type: defaultWeeklyAvailability.type,
          options: defaultWeeklyAvailability.options,
        };
      }
      const previous = previousOpenQuestions[question?.key];
      if (previous && question.type === previous[0] && question.label === previous[1]) {
        const replacement = DEFAULT_INTAKE_QUESTIONS.find(({ key }) => key === question.key);
        question = {
          ...question,
          label: replacement.label,
          type: replacement.type,
          options: replacement.options,
          detailPrompt: replacement.detailPrompt,
          detailRequired: false,
        };
      }
      const type = QUESTION_TYPES.includes(question?.type)
        ? question.type
        : "long_text";
      const options = ["single_choice", "multiple_choice"].includes(type)
        ? uniqueStrings(question?.options).slice(0, 12)
        : [];
      return {
        key:
          String(question?.key || "")
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_]/g, "_")
            .slice(0, 50) || `question_${index + 1}`,
        label: String(question?.label || "")
          .trim()
          .slice(0, 180),
        type,
        required: true,
        enabled: bool(question?.enabled, true),
        options,
        ...(type === "multiple_choice" && {
          exclusiveOptions: options.filter((option) => exclusiveIntakeOptions.includes(option)),
        }),
        ...(question?.key === "home_equipment" && { visibleWhen: homeEquipmentCondition }),
        detailPrompt:
          ["yes_no", "single_choice", "multiple_choice"].includes(type)
            ? String(question?.detailPrompt || "")
                .trim()
                .slice(0, 180)
            : "",
        detailRequired:
          type === "yes_no" && Boolean(question?.detailPrompt)
            ? bool(question?.detailRequired, false)
            : false,
      };
    })
    .filter((question) => question.label);
};

export const normalizeFollowUp = (value = {}, fallback = DEFAULT_FOLLOW_UP) => {
  const cadence = ["daily", "workout_days", "weekly"].includes(
    value?.checkIn?.cadence,
  )
    ? value.checkIn.cadence
    : fallback.checkIn.cadence;
  const normalizeFrequency = (key) => {
    const unit = ["day", "week", "month"].includes(value?.[key]?.frequencyUnit)
      ? value[key].frequencyUnit
      : fallback[key].frequencyUnit || "week";
    const legacyInterval = boundedInt(
      value?.[key]?.intervalWeeks,
      fallback[key].intervalWeeks,
      1,
      12,
    );
    const rawFrequency = value?.[key]?.frequencyInterval;
    const fallbackFrequency = fallback[key].frequencyInterval;
    const legacyWasChanged =
      value?.[key]?.intervalWeeks !== undefined &&
      legacyInterval !== fallback[key].intervalWeeks;
    const frequencyInterval = boundedInt(
      unit === "week" &&
        (rawFrequency === undefined ||
          (legacyWasChanged &&
            Number(rawFrequency) === Number(fallbackFrequency)))
        ? legacyInterval
        : rawFrequency,
      fallbackFrequency || legacyInterval,
      1,
      90,
    );
    return {
      frequencyInterval,
      frequencyUnit: unit,
      intervalWeeks:
        unit === "week" ? Math.min(12, frequencyInterval) : legacyInterval,
    };
  };
  const weightFrequency = normalizeFrequency("weight");
  const photoFrequency = normalizeFrequency("photos");
  const measurementFrequency = normalizeFrequency("measurements");
  return {
    checkIn: {
      enabled: bool(value?.checkIn?.enabled, fallback.checkIn.enabled),
      cadence,
      weekdays: uniqueStrings(
        value?.checkIn?.weekdays,
        new Set(["1", "2", "3", "4", "5", "6", "7"]),
      ).map(Number),
    },
    weight: {
      enabled: bool(value?.weight?.enabled, fallback.weight.enabled),
      ...weightFrequency,
      weekday: boundedInt(
        value?.weight?.weekday,
        fallback.weight.weekday,
        1,
        7,
      ),
      required: bool(value?.weight?.required, fallback.weight.required),
    },
    photos: {
      enabled: bool(value?.photos?.enabled, fallback.photos.enabled),
      ...photoFrequency,
      views: uniqueStringsOrFallback(
        value?.photos?.views,
        new Set(["front", "side", "back", "other"]),
        fallback.photos.views,
      ),
      required: bool(value?.photos?.required, fallback.photos.required),
    },
    measurements: {
      enabled: bool(
        value?.measurements?.enabled,
        fallback.measurements.enabled,
      ),
      ...measurementFrequency,
      fields: uniqueStringsOrFallback(
        value?.measurements?.fields,
        new Set(["waist", "chest", "hips", "arm", "thigh", "calf"]),
        fallback.measurements.fields,
      ),
      required: bool(
        value?.measurements?.required,
        fallback.measurements.required,
      ),
    },
    review: {
      enabled: bool(value?.review?.enabled, fallback.review.enabled),
      intervalWeeks: boundedInt(
        value?.review?.intervalWeeks,
        fallback.review.intervalWeeks,
        1,
        12,
      ),
      leadDays: boundedInt(
        value?.review?.leadDays,
        fallback.review.leadDays,
        0,
        14,
      ),
    },
    finalEvaluation: {
      enabled: bool(
        value?.finalEvaluation?.enabled,
        fallback.finalEvaluation.enabled,
      ),
    },
  };
};

export const defaultCoachWorkflow = () => ({
  intakeQuestions: DEFAULT_INTAKE_QUESTIONS.map((question) => ({
    ...question,
  })),
  followUp: normalizeFollowUp(DEFAULT_FOLLOW_UP),
});

export const resolvePlanFollowUp = (plan, coachSettings) =>
  plan?.followUp?.useCoachDefaults === false
    ? normalizeFollowUp(plan.followUp)
    : normalizeFollowUp(coachSettings?.followUp || DEFAULT_FOLLOW_UP);

const utcDate = (value) => {
  const key =
    value instanceof Date
      ? value.toISOString().slice(0, 10)
      : String(value || "").slice(0, 10);
  const date = new Date(`${key}T12:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? null : date;
};

const isoWeekday = (date) => (date.getUTCDay() === 0 ? 7 : date.getUTCDay());

const intervalDue = (today, start, intervalWeeks, weekday = null) => {
  if (!today || !start || today < start) return false;
  const elapsedDays = Math.floor((today - start) / 86400000);
  const week = Math.floor(elapsedDays / 7);
  const targetWeekday = weekday || isoWeekday(start);
  return week % intervalWeeks === 0 && isoWeekday(today) === targetWeekday;
};

const frequencyDue = (today, start, policy, weekday = null) => {
  if (!today || !start || today < start) return false;
  const interval = Math.max(
    1,
    Number(policy?.frequencyInterval || policy?.intervalWeeks || 1),
  );
  const unit = policy?.frequencyUnit || "week";
  if (unit === "day") {
    const elapsedDays = Math.floor((today - start) / 86400000);
    return elapsedDays % interval === 0;
  }
  if (unit === "month") {
    const elapsedMonths =
      (today.getUTCFullYear() - start.getUTCFullYear()) * 12 +
      today.getUTCMonth() -
      start.getUTCMonth();
    if (elapsedMonths < 0 || elapsedMonths % interval !== 0) return false;
    const finalDay = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0),
    ).getUTCDate();
    return today.getUTCDate() === Math.min(start.getUTCDate(), finalDay);
  }
  return intervalDue(today, start, interval, weekday);
};

export const getCoachCheckInStatus = ({ plan, policy, todayKey, checkIn, trainedToday = false }) => {
  const today = utcDate(todayKey);
  const start = utcDate(plan?.startDate);
  const end = utcDate(plan?.endDate);
  if (!plan || !policy?.enabled || !today || !start ||
      (plan.status && plan.status !== "active") || today < start || (end && today > end)) {
    return "not_scheduled";
  }
  const dayIndex = isoWeekday(today);
  const schedule = plan.weeklySchedule || [];
  const workoutToday = plan.scheduleMode === "fixed"
    ? schedule.some((day) => day.type === "training" && Number(day.dayIndex) === dayIndex)
    : plan.scheduleMode === "sequential_cycle"
      ? trainedToday || schedule[Number(plan.cycleProgress?.currentIndex || 0) % schedule.length]?.type === "training"
      : true;
  const due = policy.cadence === "daily" ||
    (policy.cadence === "workout_days" && workoutToday) ||
    (policy.cadence === "weekly" && dayIndex === Number(policy.weekdays?.[0] || 1));
  return due ? (checkIn ? "completed" : "pending") : "not_scheduled";
};

export const buildFinalEvaluationMission = (plan, followUp, assessment) => {
  if (plan?.status !== "completed" || !followUp?.finalEvaluation?.enabled) return null;
  return {
    id: `final_evaluation_${plan._id}`,
    type: "final_evaluation",
    title: "Evaluación final del plan",
    subtitle: assessment ? "Enviada a tu coach" : `Cierra «${plan.name || "tu planificación"}»`,
    required: true,
    completed: Boolean(assessment),
    planId: String(plan._id || ""),
    planName: plan.name || "",
  };
};

export const getPlanReview = (plan, policy, todayKey) => {
  const today = utcDate(todayKey);
  const start = utcDate(plan?.startDate);
  const end = utcDate(plan?.endDate);
  if (plan?.status !== "active" || !policy?.enabled || !today || !start || today < start) return null;
  const interval = Math.max(1, Number(policy.intervalWeeks) || 1);
  const duration = Math.max(1, Number(plan.durationWeeks) || 1);
  const reviewedThrough = plan.coachReview?.throughDate || "";
  for (let week = Math.min(interval, duration); ; week = Math.min(week + interval, duration)) {
    const date = new Date(start);
    date.setUTCDate(date.getUTCDate() + week * 7 - 1);
    const occurrence = end && date > end ? end : date;
    const dueDate = occurrence.toISOString().slice(0, 10);
    if (dueDate > reviewedThrough) {
      const daysRemaining = Math.round((occurrence - today) / 86400000);
      return { dueDate, daysRemaining, inWindow: daysRemaining <= Number(policy.leadDays || 0) };
    }
    if (week === duration || (end && date >= end)) return null;
  }
};

export const buildTrackingMissions = ({
  plan,
  followUp,
  todayKey,
  todayCheckIn,
  trainedToday = false,
  todayWeight,
  todayPhotos = [],
  todayMeasurement,
  finalAssessment,
  includeScheduled = false,
}) => {
  if (!plan || !followUp) return [];
  const today = utcDate(todayKey);
  const start = utcDate(plan.startDate);
  if (!today || !start) return [];
  const missions = [];
  const scheduleFor = (policy, weekday = null) => {
    const dueToday = frequencyDue(today, start, policy, weekday);
    if (!includeScheduled) return {};
    const candidate = new Date(Math.max(today.getTime(), start.getTime()));
    for (let offset = 0; offset <= 3660; offset += 1) {
      if (frequencyDue(candidate, start, policy, weekday)) {
        return { dueToday, nextDueDate: candidate.toISOString().slice(0, 10) };
      }
      candidate.setUTCDate(candidate.getUTCDate() + 1);
    }
    return { dueToday };
  };
  const checkIn = getCoachCheckInStatus({ plan, policy: followUp.checkIn, todayKey, checkIn: todayCheckIn, trainedToday });
  if (checkIn !== "not_scheduled") {
    missions.push({
      id: "check_in",
      type: "check_in",
      title: "Check-in de bienestar",
      subtitle: todayCheckIn ? "Registrado hoy" : "Sueño, energía y molestias",
      required: true,
      completed: checkIn === "completed",
    });
  }
  if (
    followUp.weight.enabled &&
    (includeScheduled || frequencyDue(today, start, followUp.weight, followUp.weight.weekday))
  ) {
    missions.push({
      id: "weight",
      type: "weight",
      title: "Peso de seguimiento",
      subtitle: todayWeight
        ? `${todayWeight.weightKg} kg registrados`
        : "Registrar peso actual",
      required: followUp.weight.required,
      completed: Boolean(todayWeight),
      ...scheduleFor(followUp.weight, followUp.weight.weekday),
    });
  }
  if (followUp.photos.enabled && (includeScheduled || frequencyDue(today, start, followUp.photos))) {
    const hasWorkoutPhoto = todayPhotos.some(
      (photo) => photo.type === "gym" && photo.sessionId,
    );
    const capturedViews = new Set(todayPhotos.map((photo) => photo.view));
    const pendingViews = followUp.photos.views.filter(
      (view) => !capturedViews.has(view),
    );
    const completed = hasWorkoutPhoto || pendingViews.length === 0;
    missions.push({
      id: "photos",
      type: "photos",
      title: "Fotos de progreso",
      subtitle: completed
        ? "Registro completado"
        : `${pendingViews.length} vista${pendingViews.length === 1 ? "" : "s"} pendiente${pendingViews.length === 1 ? "" : "s"}`,
      required: followUp.photos.required,
      completed,
      views: followUp.photos.views,
      ...scheduleFor(followUp.photos),
    });
  }
  if (
    followUp.measurements.enabled &&
    (includeScheduled || frequencyDue(today, start, followUp.measurements))
  ) {
    const pendingFields = followUp.measurements.fields.filter((field) => {
      const value = Number(todayMeasurement?.values?.[field]);
      return !Number.isFinite(value) || value <= 0;
    });
    const completed = pendingFields.length === 0;
    missions.push({
      id: "measurements",
      type: "measurements",
      title: "Medidas corporales",
      subtitle: completed
        ? "Registradas hoy"
        : todayMeasurement
          ? `${pendingFields.length} medida${pendingFields.length === 1 ? "" : "s"} pendiente${pendingFields.length === 1 ? "" : "s"}`
          : "Actualizar medidas",
      required: followUp.measurements.required,
      completed,
      fields: followUp.measurements.fields,
      ...scheduleFor(followUp.measurements),
    });
  }
  const finalMission = buildFinalEvaluationMission(plan, followUp, finalAssessment);
  if (finalMission) missions.push(finalMission);
  return missions;
};
