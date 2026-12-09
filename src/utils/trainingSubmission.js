import {
  getEntryReps,
  getEntryWeight,
  getTrainingEntryIssue,
  getTrainingSetEntries,
  hasAllTrainingSetEntries,
  isEntryMarkedDone,
  parseTrainingNumber,
} from "./trainingSetData.js";
import {
  classifyExerciseLoad,
  getTrainingLoadMetrics,
} from "./trainingLoad.js";

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const localDateKey = (date) => {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
};

export const normalizeTrainingDateKey = (value) => {
  if (value instanceof Date) return localDateKey(value);
  if (typeof value !== "string") return null;

  const candidate = value.trim().slice(0, 10);
  if (!DATE_KEY_PATTERN.test(candidate)) return null;
  const parsed = new Date(`${candidate}T12:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== candidate
  ) {
    return null;
  }
  return candidate;
};

export const buildTrainingRegistrationKey = ({ ownerId, date, routineId }) => {
  const parts = [ownerId, date, routineId].map((value) =>
    String(value || "").trim(),
  );
  return parts.every(Boolean) ? `v1:${parts.join(":")}` : undefined;
};

export const resolvePlannedTrainingSlot = ({
  weeklySchedule = [],
  scheduleMode = "fixed",
  cycleIndex = 0,
  routineId,
  date,
}) => {
  const normalizedDate = normalizeTrainingDateKey(date);
  const normalizedRoutineId = String(routineId || "");
  if (!normalizedDate || !normalizedRoutineId) return null;

  if (scheduleMode !== "fixed") {
    const expectedSlot = weeklySchedule[Number(cycleIndex) || 0];
    return expectedSlot?.type === "training" &&
      String(expectedSlot.routineId || "") === normalizedRoutineId
      ? expectedSlot
      : null;
  }

  const parsedDate = new Date(`${normalizedDate}T00:00:00Z`);
  const dayIndex = ((parsedDate.getUTCDay() + 6) % 7) + 1;
  const matches = weeklySchedule.filter(
    (slot) =>
      slot.type === "training" &&
      Number(slot.dayIndex) === dayIndex &&
      String(slot.routineId || "") === normalizedRoutineId,
  );
  return matches.length === 1 ? matches[0] : null;
};

const exerciseKey = (exercise) =>
  String(exercise.exerciseId || exercise.exerciseName || exercise.name || "");

const getSavedFractionalReps = (exercises) => {
  const counts = new Map();
  for (const exercise of exercises) {
    for (const set of exercise.sets || []) {
      for (const entry of getTrainingSetEntries(set)) {
        const reps = parseTrainingNumber(getEntryReps(entry));
        if (reps === null || Number.isInteger(reps)) continue;
        const key = JSON.stringify([exerciseKey(exercise), reps]);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
  }
  return counts;
};

export const validateTrainingSubmission = ({
  date,
  exercises,
  fallbackDate = new Date(),
  previousExercises = [],
}) => {
  const hasSubmittedDate = date !== null && date !== undefined && date !== "";
  const normalizedDate = hasSubmittedDate
    ? normalizeTrainingDateKey(date)
    : normalizeTrainingDateKey(fallbackDate);

  if (!normalizedDate) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_TRAINING_DATE",
      error: "La fecha del entrenamiento no es valida",
    };
  }

  const normalizedExercises = [];
  const savedFractionalReps = getSavedFractionalReps(previousExercises);
  for (const exercise of Array.isArray(exercises) ? exercises : []) {
    const loadType = classifyExerciseLoad(exercise);
    const requiresWeight = loadType !== "cardio";
    const usesBodyweight =
      ["bodyweight", "assisted"].includes(loadType) ||
      ["additional", "assistance"].includes(exercise.weightBasis);
    const sets = [];
    for (const [index, set] of (exercise.sets || []).entries()) {
      const entries = [];
      for (const entry of getTrainingSetEntries(set)) {
        const done = isEntryMarkedDone(entry, set);
        const reps = parseTrainingNumber(getEntryReps(entry));
        const legacyKey = JSON.stringify([exerciseKey(exercise), reps]);
        const legacyCount = savedFractionalReps.get(legacyKey) || 0;
        const issue = getTrainingEntryIssue(entry, {
          requiresWeight,
          completed: done,
          wholeReps: legacyCount === 0,
        });
        if (issue) {
          const needsWeight =
            issue === "missing_weight" || issue === "invalid_weight";
          const label = exercise.exerciseName || exercise.name || "Ejercicio";
          const code =
            usesBodyweight && done
              ? "BODYWEIGHT_SET_INCOMPLETE"
              : "INVALID_TRAINING_SET";
          const instruction = needsWeight
            ? usesBodyweight
              ? "ingresa la carga o un 0 explícito si no agregaste peso o asistencia"
              : "ingresa un peso válido"
            : issue === "fractional_reps"
              ? "ingresa un número entero de repeticiones"
              : "ingresa repeticiones mayores que cero";
          return {
            ok: false,
            status: 422,
            code,
            error: `${label}, serie ${set.order || index + 1}: ${instruction}.`,
          };
        }
        if (legacyCount) savedFractionalReps.set(legacyKey, legacyCount - 1);
        entries.push({
          ...entry,
          weightKg: parseTrainingNumber(getEntryWeight(entry)),
          reps,
          done,
          completedAt: done ? entry.completedAt : null,
        });
      }
      const { weightKg, reps } = entries[0];
      sets.push({
        ...set,
        seriesType: set.seriesType || exercise.seriesType || "serie",
        weightKg,
        reps,
        done:
          hasAllTrainingSetEntries(set, exercise.seriesType) && entries.every((entry) => entry.done),
        entries: set.entries?.length ? entries : [],
      });
    }
    normalizedExercises.push({ ...exercise, sets });
  }

  const loadMetrics = getTrainingLoadMetrics(normalizedExercises);
  if (loadMetrics.recordedSets < 1) {
    return {
      ok: false,
      status: 422,
      code: "EMPTY_TRAINING",
      error: "Registra al menos una serie antes de guardar el entrenamiento",
    };
  }

  return {
    ok: true,
    date: normalizedDate,
    exercises: normalizedExercises,
    loadMetrics,
  };
};
