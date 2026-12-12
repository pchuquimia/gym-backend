import { getTrainingLoadMetrics } from "./trainingLoad.js";

const DAY_MS = 86_400_000;

const finite = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = (value, digits = 0) => Number(finite(value).toFixed(digits));

const dateKey = (value = new Date()) => {
  const date = value instanceof Date ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
};

const shiftDateKey = (value, days) => {
  const date = new Date(`${value}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return dateKey(date);
};

const daysBetween = (from, to) => {
  if (!from || !to) return null;
  return Math.max(
    0,
    Math.floor(
      (new Date(`${to}T12:00:00.000Z`) - new Date(`${from}T12:00:00.000Z`)) /
        DAY_MS,
    ),
  );
};

const completedSets = (training = {}) => {
  if (Number.isFinite(Number(training.volumeBreakdown?.completedSets))) {
    return Number(training.volumeBreakdown.completedSets);
  }
  return (training.exercises || []).reduce(
    (sum, exercise) =>
      sum +
      (exercise.sets || []).filter(
        (set) =>
          set.done === true ||
          (set.entries || []).some((entry) => entry.done === true),
      ).length,
    0,
  );
};

const trainingLoadBreakdown = (training = {}) => {
  const calculated = training.exercises?.length
    ? getTrainingLoadMetrics(training.exercises)
    : training.volumeBreakdown || {};
  const sets = completedSets(training);
  const breakdown = {
    externalKg: finite(calculated.externalKg),
    machineKg: finite(calculated.machineKg),
    unknownKg: finite(calculated.unknownKg),
    bodyweightSets: finite(calculated.bodyweightSets),
    assistedSets: finite(calculated.assistedSets),
    machineSets: finite(calculated.machineSets),
    cardioSets: finite(calculated.cardioSets),
    unknownSets: finite(calculated.unknownSets),
  };
  const hasClassifiedLoad =
    breakdown.externalKg > 0 ||
    breakdown.machineKg > 0 ||
    breakdown.unknownKg > 0 ||
    breakdown.bodyweightSets > 0 ||
    breakdown.assistedSets > 0 ||
    breakdown.machineSets > 0 ||
    breakdown.cardioSets > 0 ||
    breakdown.unknownSets > 0;
  if (!hasClassifiedLoad && finite(training.totalVolume) > 0) {
    breakdown.unknownKg = finite(training.totalVolume);
    breakdown.unknownSets = sets;
  }
  return { ...breakdown, completedSets: sets };
};

const summarizeTrainings = (trainings = []) => {
  const loadBreakdown = trainings.reduce(
    (total, training) => {
      const load = trainingLoadBreakdown(training);
      Object.keys(total).forEach((key) => {
        total[key] += finite(load[key]);
      });
      return total;
    },
    {
      completedSets: 0,
      externalKg: 0,
      machineKg: 0,
      unknownKg: 0,
      bodyweightSets: 0,
      assistedSets: 0,
      machineSets: 0,
      cardioSets: 0,
      unknownSets: 0,
    },
  );
  return {
    sessions: trainings.length,
    volume: round(
      loadBreakdown.externalKg +
        loadBreakdown.machineKg +
        loadBreakdown.unknownKg,
    ),
    sets: loadBreakdown.completedSets,
    durationMinutes: round(
      trainings.reduce(
        (sum, item) => sum + finite(item.durationSeconds) / 60,
        0,
      ),
    ),
    loadBreakdown,
  };
};

const resolveWorkloadBasis = (...summaries) => {
  const totals = summaries.reduce(
    (result, summary) => {
      Object.keys(result).forEach((key) => {
        result[key] += finite(summary?.loadBreakdown?.[key]);
      });
      return result;
    },
    {
      externalKg: 0,
      machineKg: 0,
      unknownKg: 0,
      bodyweightSets: 0,
      assistedSets: 0,
      machineSets: 0,
      cardioSets: 0,
      unknownSets: 0,
    },
  );
  const nonComparable =
    totals.machineKg > 0 ||
    totals.unknownKg > 0 ||
    totals.bodyweightSets > 0 ||
    totals.assistedSets > 0 ||
    totals.machineSets > 0 ||
    totals.cardioSets > 0 ||
    totals.unknownSets > 0;
  return totals.externalKg > 0 && !nonComparable
    ? {
        metric: "external_volume",
        label: "Carga externa",
        unit: "kg",
        valueKey: "externalKg",
      }
    : {
        metric: "completed_sets",
        label: "Trabajo",
        unit: "series",
        valueKey: "completedSets",
      };
};

const getPlanAdherence = (plan, trainings, from, to) => {
  const empty = {
    adherence: { completed: 0, target: 0, percentage: null, available: false },
    missedSessions: [],
  };
  if (!plan || (plan.status && plan.status !== "active")) return empty;
  const start = dateKey(plan.startDate || from);
  const end = dateKey(plan.endDate || to);
  const effectiveFrom = start > from ? start : from;
  const effectiveTo = end < to ? end : to;
  if (effectiveFrom > effectiveTo) return empty;
  const slots = (plan.weeklySchedule || []).filter((slot) => slot.type === "training");
  const planId = String(plan._id || plan.id || "");
  const sessions = trainings.filter((session) =>
    planId && String(session.trainingPlanId || "") === planId &&
    session.date >= start && session.date <= to && session.date <= end,
  );
  let target = 0;
  let completed = 0;
  const missedSessions = [];
  if (plan.scheduleMode === "fixed") {
    const slotsByDay = new Map(slots.map((slot) => [Number(slot.dayIndex), slot]));
    const done = new Set(sessions.flatMap((session) => {
      const date = session.scheduleOverride?.acknowledged
        ? session.scheduleOverride.scheduledDate || session.date
        : session.date;
      const weekday = new Date(`${date}T12:00:00.000Z`).getUTCDay() || 7;
      const slot = slotsByDay.get(weekday);
      if (!slot) return [];
      const matchesSlot = session.trainingPlanSlotId
        ? String(session.trainingPlanSlotId) === String(slot.slotId)
        : slot.routineId && String(session.routineId || "") === String(slot.routineId);
      return matchesSlot ? [date] : [];
    }));
    for (let date = effectiveFrom; date <= effectiveTo; date = shiftDateKey(date, 1)) {
      const weekday = new Date(`${date}T12:00:00.000Z`).getUTCDay() || 7;
      const slot = slotsByDay.get(weekday);
      if (!slot) continue;
      target += 1;
      if (done.has(date)) completed += 1;
      else missedSessions.push({ date, focus: slot.focus || "Entrenamiento" });
    }
  } else {
    // Sequential plans advance with training and have no dated occurrences to miss.
    return empty;
  }
  return {
    adherence: {
      completed,
      target,
      percentage: target ? round((completed / target) * 100) : null,
      available: target > 0,
    },
    missedSessions,
  };
};

export const buildPlanAdherence = (plan, trainings, from, to) =>
  getPlanAdherence(plan, trainings, from, to).adherence;

const percentChange = (current, previous) =>
  previous > 0 ? round(((current - previous) / previous) * 100) : null;

export const calculateReadiness = (input = {}) => {
  const sleep = clamp(finite(input.sleep), 1, 5);
  const energy = clamp(finite(input.energy), 1, 5);
  const motivation = clamp(finite(input.motivation), 1, 5);
  const stressRecovery = 6 - clamp(finite(input.stress), 1, 5);
  const sorenessRecovery = 6 - clamp(finite(input.soreness), 1, 5);
  const jointRecovery = 6 - clamp(finite(input.jointPain), 1, 5);
  const score = round(
    ((sleep * 0.22 +
      energy * 0.24 +
      motivation * 0.14 +
      stressRecovery * 0.14 +
      sorenessRecovery * 0.14 +
      jointRecovery * 0.12) /
      5) *
      100,
  );
  const state = score >= 72 ? "ready" : score >= 48 ? "adjust" : "recover";
  const recommendation =
    state === "ready"
      ? "Puede seguir la sesion planificada y progresar si la tecnica se mantiene."
      : state === "adjust"
        ? "Conviene mantener los ejercicios y reducir entre 10% y 20% el volumen o la carga."
        : "Prioriza recuperacion o una sesion ligera; evita aumentar carga mientras persistan las molestias.";
  return { score, state, recommendation };
};

export const buildWeeklyReport = ({
  athlete = {},
  trainings = [],
  activePlan = null,
  latestCheckIn = null,
  today = new Date(),
} = {}) => {
  const todayKey = dateKey(today);
  const currentFrom = shiftDateKey(todayKey, -6);
  const previousFrom = shiftDateKey(todayKey, -13);
  const previousTo = shiftDateKey(todayKey, -7);
  const currentTrainings = trainings.filter(
    (item) => item.date >= currentFrom && item.date <= todayKey,
  );
  const previousTrainings = trainings.filter(
    (item) => item.date >= previousFrom && item.date <= previousTo,
  );
  const current = summarizeTrainings(currentTrainings);
  const previous = summarizeTrainings(previousTrainings);
  const workloadBasis = resolveWorkloadBasis(current, previous);
  const currentWorkload = finite(
    current.loadBreakdown[workloadBasis.valueKey],
  );
  const previousWorkload = finite(
    previous.loadBreakdown[workloadBasis.valueKey],
  );
  const workloadChange = percentChange(currentWorkload, previousWorkload);
  const { adherence, missedSessions } = getPlanAdherence(activePlan, trainings, currentFrom, todayKey);
  const planId = String(activePlan?._id || activePlan?.id || "");
  const outsidePlan = currentTrainings.filter(
    (session) => !planId || String(session.trainingPlanId || "") !== planId,
  ).length;
  const sorted = [...trainings].sort((a, b) => b.date.localeCompare(a.date));
  const lastTrainingDate = sorted[0]?.date || null;
  const inactiveDays = lastTrainingDate
    ? daysBetween(lastTrainingDate, todayKey)
    : null;
  const planDaysRemaining = activePlan?.endDate
    ? daysBetween(todayKey, dateKey(activePlan.endDate))
    : null;
  const checkInDate = dateKey(latestCheckIn?.dateKey || "");
  const checkInIsRecent = Boolean(checkInDate && checkInDate >= currentFrom && checkInDate <= todayKey);
  const alerts = [];
  if (inactiveDays === null || inactiveDays >= 7) {
    alerts.push({
      code: "inactive",
      severity: inactiveDays === null || inactiveDays >= 14 ? "high" : "medium",
      title:
        inactiveDays === null
          ? "Sin sesiones registradas"
          : `${inactiveDays} dias sin entrenar`,
      detail: "Conviene contactar al atleta y revisar barreras de adherencia.",
    });
  }
  if (activePlan && adherence.available && adherence.percentage < 60) {
    alerts.push({
      code: "low_adherence",
      severity: "high",
      title: `Adherencia semanal de ${adherence.percentage}%`,
      detail: `${adherence.completed} de ${adherence.target} sesiones planificadas.`,
    });
  }
  if (!activePlan) {
    alerts.push({
      code: "no_plan",
      severity: "medium",
      title: "Sin planificacion activa",
      detail: "Prepara un borrador para mantener continuidad.",
    });
  } else if (planDaysRemaining !== null && planDaysRemaining <= 7) {
    alerts.push({
      code: "plan_ending",
      planId,
      severity: "medium",
      title: "La planificacion finaliza pronto",
      detail: `${Math.max(0, planDaysRemaining)} dias restantes.`,
    });
  }
  if (
    checkInIsRecent && (latestCheckIn?.readinessState === "recover" || latestCheckIn?.jointPain >= 4)
  ) {
    alerts.push({
      code: "recovery",
      entityId: latestCheckIn._id ? String(latestCheckIn._id) : undefined,
      severity: "high",
      title: "Recuperacion comprometida",
      detail: latestCheckIn?.painAreas?.length
        ? `Molestias: ${latestCheckIn.painAreas.join(", ")}.`
        : "Revisa el ultimo check-in antes de prescribir carga.",
    });
  }

  const sessionChange = current.sessions - previous.sessions;
  const recommendation = alerts.some((item) => item.code === "recovery")
    ? "Ajustar la proxima sesion y confirmar el estado de las molestias."
    : adherence.available && adherence.percentage < 60
      ? "Reducir friccion: reprogramar las sesiones pendientes y confirmar disponibilidad."
      : workloadChange > 20
        ? `El trabajo medido por ${workloadBasis.label.toLowerCase()} subió con rapidez; mantener o progresar de forma conservadora.`
        : "Mantener la estructura actual y progresar solo con ejecucion estable.";

  return {
    generatedAt: new Date().toISOString(),
    period: { from: currentFrom, to: todayKey },
    athlete: {
      id: String(athlete.id || athlete._id || ""),
      name: athlete.name || "Atleta",
    },
    current,
    previous,
    workload: {
      basis: workloadBasis,
      current: round(currentWorkload),
      previous: round(previousWorkload),
      changePercent: workloadChange,
    },
    comparison: {
      workloadPercent: workloadChange,
      volumePercent:
        workloadBasis.metric === "external_volume" ? workloadChange : null,
      sessions: sessionChange,
      setsPercent: percentChange(current.sets, previous.sets),
    },
    adherence,
    missedSessions,
    adherenceBasis: !activePlan ? "no_plan" : activePlan.scheduleMode === "fixed" ? "calendar" : "cycle",
    outsidePlan,
    lastTrainingDate,
    inactiveDays,
    readiness: latestCheckIn
      ? {
          score: latestCheckIn.readinessScore,
          state: latestCheckIn.readinessState,
          dateKey: latestCheckIn.dateKey,
          stale: !checkInIsRecent,
        }
      : null,
    alerts,
    priority: alerts.some((item) => item.severity === "high")
      ? "high"
      : alerts.length
        ? "medium"
        : "normal",
    recommendation,
  };
};

const TRAINING_DAY_PRESETS = {
  2: [2, 5],
  3: [1, 3, 5],
  4: [1, 2, 4, 5],
  5: [1, 2, 3, 5, 6],
  6: [1, 2, 3, 4, 5, 6],
};

export const buildAssistedPlanDraft = ({
  athlete = {},
  routines = [],
  trainings = [],
  latestCheckIn = null,
  frequency,
  today = new Date(),
} = {}) => {
  const requestedFrequency = clamp(Math.round(finite(frequency) || 3), 2, 6);
  const trainingDays = TRAINING_DAY_PRESETS[requestedFrequency];
  const usableRoutines = routines
    .filter((routine) => routine.isArchived !== true)
    .slice(0, requestedFrequency);
  const goalMap = {
    volumen: "Hipertrofia",
    definicion: "Definicion",
    mantenimiento: "Mantenimiento",
  };
  const goal = goalMap[athlete.profile?.goal] || "General";
  const level =
    trainings.length >= 40
      ? "advanced"
      : trainings.length >= 12
        ? "intermediate"
        : "beginner";
  const todayKey = dateKey(today);
  const checkInDate = dateKey(latestCheckIn?.dateKey || "");
  const lowReadiness = latestCheckIn?.readinessState === "recover" &&
    checkInDate >= shiftDateKey(todayKey, -6) && checkInDate <= todayKey;
  let routineIndex = 0;
  const weeklySchedule = Array.from({ length: 7 }, (_, index) => {
    const dayIndex = index + 1;
    const isTraining = trainingDays.includes(dayIndex);
    const routine = isTraining ? usableRoutines[routineIndex++] : null;
    return {
      slotId: `slot_${dayIndex}`,
      dayIndex,
      order: dayIndex,
      type: isTraining
        ? "training"
        : dayIndex === 4 && lowReadiness
          ? "recovery"
          : "rest",
      focus: isTraining
        ? routine?.name || `Sesion ${routineIndex}`
        : "Recuperacion",
      sourceRoutineId: routine ? String(routine._id || routine.id) : "",
    };
  });
  const startDate = dateKey(today);
  const rationale = [
    `${requestedFrequency} dias distribuidos para equilibrar estimulo y recuperacion.`,
    `Nivel ${level} inferido a partir de ${trainings.length} sesiones disponibles.`,
    usableRoutines.length
      ? `${usableRoutines.length} rutinas existentes reutilizadas como punto de partida.`
      : "Los dias quedan listos para que el coach asigne o cree rutinas.",
  ];
  if (lowReadiness)
    rationale.push("Se incluyo recuperacion activa por el ultimo check-in.");
  return {
    generatedAt: new Date().toISOString(),
    source: "rules_v1",
    rationale,
    plan: {
      name: `Plan ${goal} - ${athlete.name || "Atleta"}`,
      level,
      goal,
      durationWeeks: 8,
      startDate,
      scheduleMode: "fixed",
      weeklySchedule,
      notes: `Borrador asistido. ${rationale.join(" ")}`.slice(0, 1000),
    },
  };
};

export { dateKey, shiftDateKey };
