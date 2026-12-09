import { Router } from "express";
import mongoose from "mongoose";
import { clearExerciseFacetCache } from "./exercises.js";
import {
  authorizeRoles,
  ensureCanAccessOwner,
  getAccessibleOwnerFilter,
  protect,
} from "../middleware/authMiddleware.js";
import Training from "../models/Training.js";
import TrainingDraft from "../models/TrainingDraft.js";
import Exercise from "../models/Exercise.js";
import Preference from "../models/Preference.js";
import Routine from "../models/Routine.js";
import Session from "../models/Session.js";
import TrainingPlan from "../models/TrainingPlan.js";
import {
  getExerciseLanguage,
  localizeExerciseReferences,
} from "../utils/exerciseLocalization.js";
import { buildTrainingHistoryScopeFilter } from "../utils/trainingHistoryFilter.js";
import {
  buildExerciseHistoryMatch,
  matchesExerciseHistoryTarget,
} from "../utils/exerciseHistory.js";
import {
  classifyExerciseLoad,
  getTrainingLoadMetrics,
} from "../utils/trainingLoad.js";
import {
  buildTrainingRegistrationKey,
  normalizeTrainingDateKey,
  resolvePlannedTrainingSlot,
  validateTrainingSubmission,
} from "../utils/trainingSubmission.js";
import {
  HISTORICAL_WEIGHT_BASES,
  normalizeHistoricalExerciseConfig,
} from "../utils/historicalExerciseConfig.js";
import {
  applyTrainingValueEdits,
  normalizeHistoricalValueEdits,
} from "../utils/historicalValueEdits.js";
import { convertHistoricalWeight } from "../utils/exerciseWeightMigration.js";
import { toTrainingWeightConfig } from "../utils/weightConfig.js";
import { measureDatabase } from "../middleware/performanceTiming.js";
import { enqueueAthleteMetricRefresh } from "../services/metricRefreshQueue.js";
import { refreshAthleteDailyMetric } from "../services/athleteMetricsService.js";
import {
  applyCursorFilter,
  decodeCursor,
  paginatedResult,
} from "../utils/cursorPagination.js";
import {
  calculateTimingSummary,
  normalizeTimeEvents,
} from "../utils/trainingTiming.js";

const clearCompletedTrainingDraft = async ({
  ownerId,
  startedById,
  trainingId,
}) => {
  try {
    await TrainingDraft.deleteOne({
      ownerId: String(ownerId),
      startedById: String(startedById),
      trainingRequestId: String(trainingId),
    });
  } catch (error) {
    console.error("No se pudo limpiar el borrador finalizado", error);
  }
};

const router = Router();

router.use(protect);

const queueAthleteMetricsRefresh = async (ownerId, trainingDate) => {
  try {
    await enqueueAthleteMetricRefresh(ownerId, trainingDate);
  } catch (error) {
    console.warn(
      `[metrics] No se pudo encolar el resumen diario de ${ownerId}: ${error.message}`,
    );
  }
  void refreshAthleteDailyMetric(ownerId, trainingDate).catch((error) => {
    console.warn(
      `[metrics] No se pudo actualizar el resumen diario de ${ownerId}: ${error.message}`,
    );
  });
};

const findDuplicateRegistration = ({ ownerId, date, routineId }, excludeId) => {
  if (!routineId) return null;
  return Training.findOne({
    ownerId,
    date,
    routineId,
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  })
    .sort({ updatedAt: -1, _id: -1 })
    .select("_id updatedAt ownerId sessionType supervisedBy")
    .lean();
};

const sendDuplicateRegistration = async (req, res, existing) => {
  const existingTrainingId = String(existing._id);
  const canReplace = await canMutateTraining(req, existing);
  return res.status(409).json({
    error: canReplace
      ? "Ya existe un entrenamiento para esta rutina en la fecha seleccionada"
      : "El atleta ya registró esta rutina en esa fecha. Puede editarla desde su historial.",
    code: "DUPLICATE_TRAINING",
    existingTrainingId,
    details: {
      existingTrainingId,
      updatedAt: existing.updatedAt || null,
      canReplace,
    },
  });
};

const findSubmittedTraining = (trainingId, ownerId, startedBy) => {
  if (!trainingId) return null;
  return Training.findOne({
    _id: trainingId,
    ownerId,
    ...(ownerId === startedBy
      ? { $or: [{ startedBy }, { startedBy: null }] }
      : { startedBy }),
  });
};

const sendTrainingReplay = async (res, training, startedById, requestId) => {
  await clearCompletedTrainingDraft({
    ownerId: training.ownerId,
    startedById,
    trainingId: requestId,
  });
  res.set("Idempotent-Replay", "true");
  return res.status(200).json(training);
};

const sendTrainingVersionConflict = (res, isReplacement) =>
  res.status(409).json({
    error: isReplacement
      ? "La sesión guardada cambió. Revisa el registro antes de reemplazarlo."
      : "Esta sesión cambió en otro dispositivo. Tus cambios siguen en pantalla.",
    code: isReplacement
      ? "TRAINING_REPLACEMENT_CHANGED"
      : "TRAINING_EDIT_CHANGED",
  });

const matchesTrainingWrite = (receipt, requestId, actorId) =>
  requestId &&
  receipt?.requestId === requestId &&
  receipt?.startedById === actorId;

const canMutateTraining = async (req, training) => {
  if (!training?.ownerId) return false;
  if (String(training.ownerId) === String(req.user.id)) return true;
  if (!(await ensureCanAccessOwner(req, training.ownerId))) return false;
  return (
    ["Admin", "Entrenador"].includes(req.user.role) &&
    training.sessionType === "supervised" &&
    String(training.supervisedBy || "") === String(req.user.id)
  );
};

const toIsoWeek = (iso) => {
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNum = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNum).padStart(2, "0")}`;
};

const enrichTrainingExercises = async (exercises = []) => {
  if (!Array.isArray(exercises) || !exercises.length) return [];
  const ids = Array.from(
    new Set(
      exercises
        .map((exercise) => String(exercise.exerciseId || ""))
        .filter(Boolean),
    ),
  );
  const catalog = ids.length
    ? await Exercise.find(
        { _id: { $in: ids } },
        "_id primaryMuscleGroup primaryMuscles secondaryMuscles stabilizerMuscles equipment loadType weightConfig movementMode name",
      ).lean()
    : [];
  const byId = new Map(
    catalog.map((exercise) => [String(exercise._id), exercise]),
  );

  return exercises.map((exercise) => {
    const metadata = byId.get(String(exercise.exerciseId || "")) || {};
    const enriched = {
      ...exercise,
      primaryMuscleGroup:
        exercise.primaryMuscleGroup ||
        metadata.primaryMuscleGroup ||
        exercise.muscleGroup ||
        "",
      primaryMuscles: exercise.primaryMuscles?.length
        ? exercise.primaryMuscles
        : metadata.primaryMuscles || [],
      secondaryMuscles: exercise.secondaryMuscles?.length
        ? exercise.secondaryMuscles
        : metadata.secondaryMuscles || [],
      stabilizerMuscles: exercise.stabilizerMuscles?.length
        ? exercise.stabilizerMuscles
        : metadata.stabilizerMuscles || [],
      equipment: exercise.equipment?.length
        ? exercise.equipment
        : metadata.equipment || [],
      loadType: exercise.loadType || metadata.loadType || "",
      ...(exercise.weightBasis
        ? {
            weightBasis: exercise.weightBasis,
            barWeightKg: Math.max(0, Number(exercise.barWeightKg || 0)),
            implementCount: Math.min(
              4,
              Math.max(1, Number(exercise.implementCount || 1)),
            ),
          }
        : toTrainingWeightConfig({
            ...metadata,
            ...exercise,
            weightConfig: metadata.weightConfig,
          })),
    };
    enriched.loadType = classifyExerciseLoad({
      ...metadata,
      ...enriched,
      exerciseName: exercise.exerciseName || metadata.name,
    });
    return enriched;
  });
};

const getOrderContext = (plannedOrder, actualOrder, isExtra = false) => {
  if (isExtra) return "extra";
  if (!plannedOrder || !actualOrder) return "normal";
  if (actualOrder === 1) return plannedOrder === 1 ? "first" : "early";
  if (actualOrder === plannedOrder) return "normal";
  if (actualOrder < plannedOrder) return "early";
  return "fatigued";
};

const normalizeExerciseOrders = (exercises = []) =>
  Array.isArray(exercises)
    ? exercises
        .map((ex, idx) => {
          const actualOrder =
            Number(ex.actualOrder ?? ex.order ?? idx + 1) || idx + 1;
          const plannedOrder =
            Number(ex.plannedOrder ?? actualOrder) || actualOrder;
          return {
            ...ex,
            order: actualOrder,
            actualOrder,
            plannedOrder,
            orderContext:
              ex.orderContext ||
              getOrderContext(plannedOrder, actualOrder, Boolean(ex.isExtra)),
          };
        })
        .sort(
          (a, b) =>
            a.actualOrder - b.actualOrder || a.plannedOrder - b.plannedOrder,
        )
    : [];

const buildOrderSignature = (exercises = []) =>
  (Array.isArray(exercises) ? exercises : [])
    .map((exercise) => exercise.exerciseId || "")
    .filter(Boolean)
    .join("|");

const resolveTrainingProgressScope = async (req, payload, current = null) => {
  if (current?.progressScopeId) return current.progressScopeId;
  if (!payload.routineId) return "";

  const routine = await Routine.findById(
    payload.routineId,
    "ownerId progressScopeId",
  ).lean();
  if (!routine?.progressScopeId) return "";
  if (!(await ensureCanAccessOwner(req, routine.ownerId || payload.ownerId))) {
    return "";
  }
  return routine.progressScopeId;
};

// GET /api/trainings/routine-counts
router.get("/routine-counts", async (req, res, next) => {
  try {
    const ownerFilter = await getAccessibleOwnerFilter(req);
    const counts = await Training.aggregate([
      {
        $match: {
          ...ownerFilter,
          routineId: { $type: "string", $ne: "" },
        },
      },
      {
        $group: {
          _id: "$routineId",
          count: { $sum: 1 },
          lastPerformedAt: { $max: "$date" },
        },
      },
      { $sort: { count: -1, _id: 1 } },
    ]);

    res.set("Cache-Control", "private, no-store");
    res.json(
      counts.map((item) => ({
        routineId: item._id,
        count: item.count,
        lastPerformedAt: item.lastPerformedAt || null,
      })),
    );
  } catch (error) {
    next(error);
  }
});

// GET /api/trainings/exercise-counts?athleteId=
// Conteo ligero para localizar ejercicios con historial sin descargar sus series.
router.get("/exercise-counts", async (req, res, next) => {
  try {
    const ownerFilter = await getAccessibleOwnerFilter(req);
    const [trainingRows, sessionRows] = await Promise.all([
      Training.aggregate([
        { $match: ownerFilter },
        { $unwind: "$exercises" },
        {
          $match: {
            "exercises.exerciseId": { $nin: [null, ""] },
            "exercises.sets.0": { $exists: true },
          },
        },
        {
          $group: {
            _id: "$exercises.exerciseId",
            recordIds: { $addToSet: { $toString: "$_id" } },
            lastDate: { $max: "$date" },
            historicalGroup: {
              $first: {
                $ifNull: [
                  "$exercises.primaryMuscleGroup",
                  "$exercises.muscleGroup",
                ],
              },
            },
            historicalName: { $first: "$exercises.exerciseName" },
          },
        },
      ]).option({ maxTimeMS: 10000 }),
      Session.aggregate([
        {
          $match: {
            ...ownerFilter,
            exerciseId: { $nin: [null, ""] },
            "sets.0": { $exists: true },
          },
        },
        {
          $group: {
            _id: "$exerciseId",
            recordIds: { $addToSet: { $toString: "$_id" } },
            lastDate: { $max: "$date" },
            historicalName: { $first: "$exerciseName" },
          },
        },
      ]).option({ maxTimeMS: 10000 }),
    ]);

    const exerciseIds = Array.from(
      new Set(
        [...trainingRows, ...sessionRows]
          .map((row) => String(row._id || ""))
          .filter(Boolean),
      ),
    );
    const catalog = exerciseIds.length
      ? await Exercise.find(
          { _id: { $in: exerciseIds } },
          "_id primaryMuscleGroup muscle primaryMuscle",
        ).lean()
      : [];
    const catalogGroups = new Map(
      catalog.map((exercise) => [
        String(exercise._id),
        exercise.primaryMuscleGroup ||
          exercise.muscle ||
          exercise.primaryMuscle ||
          "Sin grupo",
      ]),
    );
    const counts = new Map();
    const getCount = (exerciseId) => {
      if (!counts.has(exerciseId)) {
        counts.set(exerciseId, {
          exerciseId,
          trainingRecordIds: new Set(),
          legacyRecordIds: new Set(),
          lastDate: null,
          historicalGroup: "",
          historicalName: "",
        });
      }
      return counts.get(exerciseId);
    };

    trainingRows.forEach((row) => {
      const exerciseId = String(row._id || "");
      if (!exerciseId) return;
      const count = getCount(exerciseId);
      row.recordIds.forEach((id) => count.trainingRecordIds.add(String(id)));
      count.lastDate =
        !count.lastDate || String(row.lastDate) > String(count.lastDate)
          ? row.lastDate
          : count.lastDate;
      count.historicalGroup = row.historicalGroup || "";
      count.historicalName = row.historicalName || "";
    });
    sessionRows.forEach((row) => {
      const exerciseId = String(row._id || "");
      if (!exerciseId) return;
      const count = getCount(exerciseId);
      row.recordIds.forEach((id) => count.legacyRecordIds.add(String(id)));
      count.lastDate =
        !count.lastDate || String(row.lastDate) > String(count.lastDate)
          ? row.lastDate
          : count.lastDate;
      if (!count.historicalName)
        count.historicalName = row.historicalName || "";
    });

    const groupRecordIds = new Map();
    const allRecordIds = new Set();
    const exercises = Array.from(counts.values())
      .map((count) => {
        const group =
          catalogGroups.get(count.exerciseId) ||
          count.historicalGroup ||
          "Sin grupo";
        if (!groupRecordIds.has(group)) groupRecordIds.set(group, new Set());
        const groupIds = groupRecordIds.get(group);
        count.trainingRecordIds.forEach((id) => {
          const key = `training:${id}`;
          groupIds.add(key);
          allRecordIds.add(key);
        });
        count.legacyRecordIds.forEach((id) => {
          const key = `session:${id}`;
          groupIds.add(key);
          allRecordIds.add(key);
        });
        return {
          exerciseId: count.exerciseId,
          name: count.historicalName || count.exerciseId,
          group,
          count: count.trainingRecordIds.size + count.legacyRecordIds.size,
          trainingCount: count.trainingRecordIds.size,
          legacyCount: count.legacyRecordIds.size,
          lastDate: count.lastDate,
        };
      })
      .sort(
        (left, right) =>
          right.count - left.count ||
          left.exerciseId.localeCompare(right.exerciseId),
      );
    const groups = Array.from(groupRecordIds, ([group, recordIds]) => ({
      group,
      count: recordIds.size,
    })).sort(
      (left, right) =>
        right.count - left.count || left.group.localeCompare(right.group, "es"),
    );

    res.set("Cache-Control", "private, no-store");
    res.json({
      totalSessions: allRecordIds.size,
      exercises,
      groups,
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/trainings/exercise-history?exerciseId=&exerciseName=&athleteId=
router.get("/exercise-history", async (req, res, next) => {
  try {
    const exerciseId = String(req.query.exerciseId || "").trim();
    const exerciseName = String(req.query.exerciseName || "").trim();
    if (!exerciseId && !exerciseName) {
      return res.status(400).json({
        error: "Se requiere exerciseId o exerciseName",
      });
    }

    const exerciseMatch = buildExerciseHistoryMatch({
      exerciseId,
      exerciseName,
    });
    const filter = await getAccessibleOwnerFilter(req, exerciseMatch);
    const trainings = await Training.find(
      filter,
      "date createdAt routineId routineName trainingPlanId trainingPlanSlotId progressScopeId branch exercises.exerciseId exercises.exerciseName exercises.movementMode exercises.weightBasis exercises.barWeightKg exercises.implementCount exercises.equipment exercises.loadType exercises.seriesType exercises.plannedSetCount exercises.sets.order exercises.sets.seriesType exercises.sets.weightKg exercises.sets.reps exercises.sets.done exercises.sets.entries.order exercises.sets.entries.weightKg exercises.sets.entries.reps exercises.sets.entries.done exercises.sets.entries.completedAt",
    )
      .sort({ date: -1, createdAt: -1 })
      .maxTimeMS(10000)
      .lean();

    const items = trainings
      .map((training) => ({
        ...training,
        exercises: (training.exercises || []).filter((exercise) =>
          matchesExerciseHistoryTarget(exercise, {
            exerciseId,
            exerciseName,
          }),
        ),
      }))
      .filter((training) => training.exercises.length > 0);

    res.set("Cache-Control", "private, no-store");
    res.json({ count: items.length, items });
  } catch (error) {
    next(error);
  }
});

// POST /api/trainings/exercise-weight-migration
// Simula o aplica una conversión completa de un ejercicio para un atleta.
router.post(
  "/exercise-weight-migration",
  authorizeRoles("Admin"),
  async (req, res, next) => {
    try {
      const exerciseId = String(req.body.exerciseId || "").trim();
      const apply = req.body.apply === true;
      const conversion = String(req.body.conversion || "keep");
      const sourceBases = new Set(
        (Array.isArray(req.body.sourceBases) ? req.body.sourceBases : [])
          .map(String)
          .filter((basis) => HISTORICAL_WEIGHT_BASES.has(basis)),
      );
      if (!exerciseId) {
        return res.status(400).json({ error: "Selecciona un ejercicio" });
      }
      if (!sourceBases.size) {
        return res
          .status(400)
          .json({ error: "Selecciona los registros de origen" });
      }
      if (!["keep", "from_total", "to_total"].includes(conversion)) {
        return res.status(400).json({ error: "La conversión no es válida" });
      }

      const targetConfig = normalizeHistoricalExerciseConfig(
        {
          movementMode: "bilateral",
          weightBasis: req.body.targetConfig?.weightBasis,
          barWeightKg: req.body.targetConfig?.barWeightKg,
          implementCount: req.body.targetConfig?.implementCount,
        },
        {},
      );
      if (targetConfig.weightBasis === "legacy") {
        return res
          .status(400)
          .json({ error: "El método futuro no puede ser histórico" });
      }
      const ownerFilter = await getAccessibleOwnerFilter(req);
      const ownerId = ownerFilter.ownerId;
      const [catalogExercise, trainings, sessions] = await Promise.all([
        Exercise.findById(exerciseId),
        Training.find({
          ...ownerFilter,
          "exercises.exerciseId": exerciseId,
        }).sort({ date: 1 }),
        Session.find({ ...ownerFilter, exerciseId }).sort({ date: 1 }),
      ]);
      if (!catalogExercise) {
        return res.status(404).json({ error: "No se encontró el ejercicio" });
      }

      const transformWeight = (value, sourceConfig) =>
        convertHistoricalWeight(value, {
          conversion,
          sourceConfig,
          targetConfig,
        });
      const samples = [];
      let trainingRecords = 0;
      let sessionRecords = 0;
      let values = 0;
      const dates = new Set();
      const changedTrainingIds = new Set();
      const originalTrainings = [];
      const originalSessions = [];

      trainings.forEach((training) => {
        let changed = false;
        training.exercises.forEach((exercise) => {
          if (
            String(exercise.exerciseId) !== exerciseId ||
            !sourceBases.has(exercise.weightBasis || "legacy")
          )
            return;
          if (!changed) originalTrainings.push(training.toObject());
          changed = true;
          trainingRecords += 1;
          const before = [];
          const after = [];
          exercise.sets.forEach((set) => {
            const entries = set.entries.length ? set.entries : [set];
            entries.forEach((entry) => {
              const sourceValue = entry.weightKg;
              const targetValue = transformWeight(sourceValue, exercise);
              if (
                Number.isFinite(Number(sourceValue)) &&
                Number(sourceValue) > 0
              ) {
                before.push(Number(sourceValue));
                after.push(Number(targetValue));
                values += 1;
              }
              entry.weightKg = targetValue;
            });
            if (!set.entries.length)
              set.weightKg = transformWeight(set.weightKg, exercise);
          });
          if (samples.length < 8) {
            samples.push({
              date: training.date,
              routineName: training.routineName,
              source: "training",
              before,
              after,
            });
          }
          exercise.weightBasis = targetConfig.weightBasis;
          exercise.barWeightKg = targetConfig.barWeightKg;
          exercise.implementCount = targetConfig.implementCount;
        });
        if (changed) {
          dates.add(training.date);
          changedTrainingIds.add(String(training._id));
          training.markModified("exercises");
          const metrics = getTrainingLoadMetrics(training.exercises);
          training.totalVolume = metrics.recordedKg;
          training.volumeBreakdown = metrics;
        }
      });

      sessions.forEach((session) => {
        if (!sourceBases.has(session.weightBasis || "legacy")) return;
        originalSessions.push(session.toObject());
        sessionRecords += 1;
        const before = [];
        const after = [];
        session.sets.forEach((set) => {
          const sourceValue = set.weight;
          const targetValue = transformWeight(sourceValue, session);
          if (Number.isFinite(Number(sourceValue)) && Number(sourceValue) > 0) {
            before.push(Number(sourceValue));
            after.push(Number(targetValue));
            values += 1;
          }
          set.weight = targetValue;
        });
        dates.add(session.date);
        if (samples.length < 8) {
          samples.push({
            date: session.date,
            routineName: session.routineName,
            source: "session",
            before,
            after,
          });
        }
        session.weightBasis = targetConfig.weightBasis;
        session.barWeightKg = targetConfig.barWeightKg;
        session.implementCount = targetConfig.implementCount;
      });

      const result = {
        mode: apply ? "apply" : "preview",
        exerciseId,
        trainingRecords,
        sessionRecords,
        values,
        dates: dates.size,
        samples,
        targetConfig: {
          weightBasis: targetConfig.weightBasis,
          barWeightKg: targetConfig.barWeightKg,
          implementCount: targetConfig.implementCount,
        },
      };
      if (!apply) return res.json(result);

      const backupKey = `exercise-weight-editor:${exerciseId}:${new Date().toISOString()}`;
      await mongoose.connection.db
        .collection("databaseRepairBackups")
        .insertOne({
          repairKey: backupKey,
          repairType: "exercise-weight-editor-v1",
          ownerId,
          exerciseId,
          createdAt: new Date(),
          exercise: catalogExercise.toObject(),
          trainings: originalTrainings,
          sessions: originalSessions,
        });

      catalogExercise.weightConfig = {
        basis: targetConfig.weightBasis,
        barWeightKg: targetConfig.barWeightKg,
        implementCount: targetConfig.implementCount,
      };
      const dbSession = await mongoose.startSession();
      try {
        await dbSession.withTransaction(async () => {
          await catalogExercise.save({ session: dbSession });
          for (const training of trainings) {
            if (changedTrainingIds.has(String(training._id))) {
              await training.save({ session: dbSession });
            }
          }
          for (const session of sessions) {
            if (
              originalSessions.some(
                (item) => String(item._id) === String(session._id),
              )
            ) {
              await session.save({ session: dbSession });
            }
          }
        });
      } finally {
        await dbSession.endSession();
      }
      clearExerciseFacetCache();
      for (const date of dates) {
        try {
          await queueAthleteMetricsRefresh(ownerId, date);
        } catch (error) {
          console.warn(
            `[metrics] No se pudo encolar la fecha ${date}: ${error.message}`,
          );
        }
      }
      res.set("Cache-Control", "private, no-store");
      res.json({ ...result, backupKey, verified: true });
    } catch (error) {
      next(error);
    }
  },
);

// GET /api/trainings/summary?from=&to=&routineId=
router.get("/summary", async (req, res, next) => {
  try {
    const { from, to, routineId } = req.query;
    let filter = await getAccessibleOwnerFilter(req);
    if (from || to) {
      filter.date = {};
      if (from) filter.date.$gte = from;
      if (to) filter.date.$lte = to;
    }
    if (routineId) filter.routineId = routineId;

    // Obtenemos las últimas 300 sesiones para el rango solicitado (suficiente para dashboard)
    const trainings = await measureDatabase(res, () =>
      Training.find(
        filter,
        "date routineId routineName branch routineBranch durationSeconds totalVolume exercises",
      )
        .sort({ date: -1 })
        .limit(300)
        .lean(),
    );

    // Volumen total y gráfica semanal
    const byWeek = new Map();
    let totalVolume = 0;
    trainings.forEach((t) => {
      const date = t.date || t.createdAt;
      if (!date) return;
      const vol = getTrainingLoadMetrics(t.exercises).recordedKg;
      totalVolume += vol;
      const wk = toIsoWeek(date);
      if (!wk) return;
      byWeek.set(wk, (byWeek.get(wk) || 0) + vol);
    });

    const chart = Array.from(byWeek.entries())
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([x, y]) => ({ x, y }));

    const sessionsCount = trainings.length;

    // Objetivos desde preferencias
    let objectives = [];
    try {
      const pref = await measureDatabase(res, () =>
        Preference.findOne({ userId: req.user.id }).lean(),
      );
      if (pref?.goals) {
        objectives = Object.entries(pref.goals).map(([key, obj]) => ({
          key,
          label: obj.label || key,
          value: Number(obj.current) || 0,
          goal: Number(obj.target) || 0,
          unit: obj.unit || "kg",
        }));
      }
    } catch (_e) {
      objectives = [];
    }

    // Recent sessions ligeras
    const recentSessions = trainings.slice(0, 5).map((t) => ({
      id: t._id || t.id,
      date: t.date,
      routineId: t.routineId,
      routineName: t.routineName,
      branch: t.branch || t.routineBranch,
      totalVolume: t.totalVolume,
      durationSeconds: t.durationSeconds,
    }));

    res.set("Cache-Control", "private, no-store");
    res.json({
      chart,
      totalVolume,
      sessionsCount,
      prs: 0, // se puede calcular después con endpoint dedicado
      recentSessions,
      objectives,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/trainings?page=1&limit=200&from=YYYY-MM-DD&to=YYYY-MM-DD&fields=date,routineName
router.get("/", async (req, res, next) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(
      Math.max(parseInt(req.query.limit, 10) || 2000, 1),
      5000,
    );
    const from = req.query.from;
    const to = req.query.to;
    const fields = req.query.fields
      ? req.query.fields.split(",").join(" ")
      : null; // null = all fields
    const routineId = req.query.routineId;
    const progressScopeId = req.query.progressScopeId;
    const includeTrainingPlanId = req.query.includeTrainingPlanId;
    const excludeProgressScopeId = req.query.excludeProgressScopeId;

    let filter = await getAccessibleOwnerFilter(req);
    if (from || to) {
      filter.date = {};
      if (from) filter.date.$gte = from;
      if (to) filter.date.$lte = to;
    }
    if (routineId) {
      filter.routineId = routineId;
    }
    Object.assign(
      filter,
      buildTrainingHistoryScopeFilter({
        progressScopeId,
        includeTrainingPlanId,
        excludeProgressScopeId,
      }),
    );
    const cursor = decodeCursor(req.query.cursor);
    filter = applyCursorFilter(filter, cursor);

    const trainingRows = await measureDatabase(res, () =>
      Training.find(filter, fields || undefined)
        .sort({ date: -1, _id: -1 })
        .skip(cursor ? 0 : (page - 1) * limit)
        .limit(limit + 1)
        .maxTimeMS(10000)
        .lean(),
    );
    const paginated = paginatedResult(trainingRows, limit);

    res.set("Cache-Control", "no-store");
    const localizedTrainings = await measureDatabase(res, () =>
      localizeExerciseReferences(paginated.items, getExerciseLanguage(req)),
    );
    const includeMeta = req.query.meta === "true";
    if (includeMeta) {
      res.json({
        page,
        limit,
        count: localizedTrainings.length,
        hasMore: paginated.hasMore,
        nextCursor: paginated.nextCursor,
        items: localizedTrainings,
      });
    } else {
      res.json(localizedTrainings);
    }
  } catch (err) {
    next(err);
  }
});

// GET /api/trainings/:id
router.get("/:id", async (req, res, next) => {
  try {
    const fields = req.query.fields
      ? req.query.fields.split(",").join(" ")
      : undefined;
    const training = await Training.findById(req.params.id, fields).lean();
    if (!training) return res.status(404).json({ error: "Not found" });
    if (!(await ensureCanAccessOwner(req, training.ownerId))) {
      return res.status(403).json({ error: "No autorizado" });
    }
    res.set("Cache-Control", "private, no-store");
    res.json(
      await localizeExerciseReferences(training, getExerciseLanguage(req)),
    );
  } catch (err) {
    next(err);
  }
});

router.post("/", async (req, res, next) => {
  try {
    const payload = { ...req.body };
    const ownerId = String(payload.ownerId || req.user.id);
    if (!(await ensureCanAccessOwner(req, ownerId))) {
      return res.status(403).json({ error: "No autorizado" });
    }
    payload.ownerId = ownerId;
    // The plan or routine may have changed since the original write succeeded.
    payload._id = payload.id || payload._id;
    delete payload.id;
    delete payload.replacementReceipt;
    delete payload.editReceipt;
    const replay = await findSubmittedTraining(
      payload._id,
      ownerId,
      req.user.id,
    );
    if (replay) return sendTrainingReplay(res, replay, req.user.id, payload._id);

    const normalizedDate = normalizeTrainingDateKey(payload.date || new Date());
    if (!normalizedDate) {
      return res.status(400).json({
        error: "La fecha del entrenamiento no es válida",
        code: "INVALID_TRAINING_DATE",
      });
    }
    payload.date = normalizedDate;
    const duplicate = await findDuplicateRegistration(payload, payload._id);
    if (duplicate) return await sendDuplicateRegistration(req, res, duplicate);

    if (payload.routineId) {
      const routine = await Routine.findOne({
        _id: payload.routineId,
        ownerId,
        isArchived: { $ne: true },
      }).lean();
      if (!routine) {
        return res.status(400).json({
          error: "La rutina ya no esta disponible para entrenar",
        });
      }
    }
    let linkedPlan = null;
    let linkedPlanSlot = null;
    let linkedPlanSlotIndex = -1;
    if (payload.trainingPlanId || payload.trainingPlanSlotId) {
      linkedPlan = await TrainingPlan.findOne({
        _id: payload.trainingPlanId,
        athleteId: ownerId,
        status: "active",
        "weeklySchedule.slotId": payload.trainingPlanSlotId,
      }).lean();
      if (!linkedPlan) {
        return res.status(400).json({
          error: "El bloque seleccionado no pertenece al plan vigente",
        });
      }
      linkedPlanSlotIndex = (linkedPlan.weeklySchedule || []).findIndex(
        (day) => day.slotId === payload.trainingPlanSlotId,
      );
      linkedPlanSlot = linkedPlan.weeklySchedule?.[linkedPlanSlotIndex];
      if (
        !linkedPlanSlot ||
        linkedPlanSlot.type !== "training" ||
        String(linkedPlanSlot.routineId) !== String(payload.routineId)
      ) {
        return res.status(400).json({
          error: "La rutina no corresponde al bloque seleccionado",
        });
      }
    }
    const isSupervised = ownerId !== req.user.id;
    payload.sessionType = isSupervised ? "supervised" : "personal";
    payload.startedBy = req.user.id;
    payload.supervisedBy = isSupervised ? req.user.id : null;
    delete payload.durationOverrideSeconds;
    payload.registrationKey = buildTrainingRegistrationKey({
      ownerId,
      date: payload.date,
      routineId: payload.routineId,
    });
    if (linkedPlan && linkedPlanSlot) {
      const date = new Date(`${payload.date}T00:00:00Z`);
      const mondayDayIndex = ((date.getUTCDay() + 6) % 7) + 1;
      const expectedCycleIndex = Number(
        linkedPlan.cycleProgress?.currentIndex || 0,
      );
      const plannedSlot = resolvePlannedTrainingSlot({
        weeklySchedule: linkedPlan.weeklySchedule || [],
        scheduleMode: linkedPlan.scheduleMode,
        cycleIndex: expectedCycleIndex,
        routineId: payload.routineId,
        date: payload.date,
      });
      if (
        plannedSlot?.slotId &&
        String(plannedSlot.slotId) !== String(linkedPlanSlot.slotId)
      ) {
        linkedPlanSlot = plannedSlot;
        linkedPlanSlotIndex = (linkedPlan.weeklySchedule || []).findIndex(
          (day) => String(day.slotId) === String(plannedSlot.slotId),
        );
        payload.trainingPlanSlotId = plannedSlot.slotId;
      }
      const requiresAcknowledgement =
        (linkedPlan.scheduleMode === "fixed" &&
          Number(linkedPlanSlot.dayIndex) !== mondayDayIndex) ||
        (linkedPlan.scheduleMode !== "fixed" &&
          linkedPlanSlotIndex !== expectedCycleIndex);
      if (requiresAcknowledgement && !payload.scheduleOverride?.acknowledged) {
        const replay = await findSubmittedTraining(
          payload._id,
          ownerId,
          req.user.id,
        );
        if (replay) {
          return sendTrainingReplay(res, replay, req.user.id, payload._id);
        }
        return res.status(409).json({
          error: "Confirma que deseas guardar este entrenamiento en un día distinto al planificado.",
          code: "TRAINING_SCHEDULE_CONFIRMATION_REQUIRED",
          details: {
            selectedDayIndex: Number(linkedPlanSlot.dayIndex),
            scheduleMode: linkedPlan.scheduleMode,
            actualDate: payload.date,
          },
        });
      }
      payload.scheduleOverride = requiresAcknowledgement
        ? {
            acknowledged: true,
            scheduledDate: String(
              payload.scheduleOverride?.scheduledDate || "",
            ).slice(0, 10),
            actualDate: payload.date,
            selectedDayIndex: Number(linkedPlanSlot.dayIndex) || null,
            scheduleMode: linkedPlan.scheduleMode,
            acknowledgedAt:
              payload.scheduleOverride?.acknowledgedAt ||
              new Date().toISOString(),
          }
        : undefined;
    } else {
      payload.scheduleOverride = undefined;
    }
    payload.progressScopeId = await resolveTrainingProgressScope(req, payload);
    payload.exercises = normalizeExerciseOrders(
      await enrichTrainingExercises(payload.exercises),
    );
    payload.orderSignature =
      String(payload.orderSignature || "").trim() ||
      buildOrderSignature(payload.exercises);
    payload.timeEvents = normalizeTimeEvents(payload.timeEvents);
    const timingSummary = calculateTimingSummary(payload.timeEvents);
    if (payload.timeEvents.length > 0) {
      payload.durationSeconds = timingSummary.durationSeconds;
      payload.exerciseDurations = timingSummary.exerciseDurations;
    }
    payload.workSeconds = timingSummary.workSeconds;
    payload.restSeconds = timingSummary.restSeconds;
    payload.preparationSeconds = timingSummary.preparationSeconds;
    payload.pauseSeconds = timingSummary.pauseSeconds;
    const submission = validateTrainingSubmission({
      date: payload.date,
      exercises: payload.exercises,
    });
    if (!submission.ok) {
      return res.status(submission.status).json({
        error: submission.error,
        code: submission.code,
      });
    }
    payload.exercises = submission.exercises;
    const loadMetrics = submission.loadMetrics;
    payload.totalVolume = loadMetrics.recordedKg;
    payload.volumeBreakdown = loadMetrics;

    let training;
    try {
      training = await Training.create(payload);
    } catch (createError) {
      if (createError?.code === 11000) {
        const replay = await findSubmittedTraining(
          payload._id,
          ownerId,
          req.user.id,
        );
        if (replay) {
          return sendTrainingReplay(res, replay, req.user.id, payload._id);
        }
        const duplicate = await findDuplicateRegistration(payload, payload._id);
        if (duplicate) return await sendDuplicateRegistration(req, res, duplicate);
      }
      throw createError;
    }
    const registrationWarnings = [];
    if (
      loadMetrics.completedSets === 0 &&
      ["flexible_guided", "sequential_cycle"].includes(linkedPlan?.scheduleMode)
    ) {
      registrationWarnings.push({
        code: "PLAN_CYCLE_UNCHANGED",
        message: "La sesión se guardó sin avanzar el ciclo. Completa al menos una serie para avanzar.",
      });
    }
    if (payload.routineId && loadMetrics.completedSets > 0) {
      try {
        const cycleModes = ["flexible_guided", "sequential_cycle"];
        const plan = linkedPlan
          ? linkedPlan
          : await TrainingPlan.findOne({
              athleteId: ownerId,
              status: "active",
              scheduleMode: { $in: cycleModes },
              "weeklySchedule.routineId": payload.routineId,
            }).lean();
        const schedule = plan?.weeklySchedule || [];
        const currentIndex = Number(plan?.cycleProgress?.currentIndex || 0);
        const selectedIndex = payload.trainingPlanSlotId
          ? schedule.findIndex(
              (day) => day.slotId === payload.trainingPlanSlotId,
            )
          : currentIndex;
        const selected = schedule[selectedIndex];
        const acceptedOverride = Boolean(
          payload.scheduleOverride?.acknowledged,
        );
        if (
          plan &&
          cycleModes.includes(plan.scheduleMode) &&
          selected?.type === "training" &&
          (payload.trainingPlanSlotId
            ? selected.slotId === payload.trainingPlanSlotId
            : String(selected.routineId) === String(payload.routineId)) &&
          (selectedIndex === currentIndex || acceptedOverride) &&
          plan.cycleProgress?.lastTrainingId !== String(training._id)
        ) {
          const nextIndex = (selectedIndex + 1) % schedule.length;
          const advancedPlan = await TrainingPlan.findOneAndUpdate(
            {
              _id: plan._id,
              athleteId: ownerId,
              status: "active",
              "cycleProgress.currentIndex": currentIndex,
              "cycleProgress.lastTrainingId":
                plan.cycleProgress?.lastTrainingId || null,
              ...(plan.updatedAt ? { updatedAt: plan.updatedAt } : {}),
            },
            {
              $set: {
                "cycleProgress.currentIndex": nextIndex,
                "cycleProgress.lastAdvancedAt": new Date(),
                "cycleProgress.lastTrainingId": String(training._id),
              },
              $inc: {
                "cycleProgress.completedCycles": nextIndex === 0 ? 1 : 0,
              },
            },
            { new: true, runValidators: true },
          );
          if (!advancedPlan) {
            const latestPlan = await TrainingPlan.findById(
              plan._id,
              "cycleProgress",
            ).lean();
            if (
              latestPlan?.cycleProgress?.lastTrainingId !== String(training._id)
            ) {
              const conflict = new Error(
                "El plan cambio mientras se registraba el entrenamiento",
              );
              conflict.code = "PLAN_CYCLE_CONFLICT";
              throw conflict;
            }
          }
        }
      } catch (cycleError) {
        console.error(
          "No se pudo avanzar el ciclo de entrenamiento",
          cycleError,
        );
        registrationWarnings.push({
          code: cycleError?.code || "PLAN_CYCLE_NOT_ADVANCED",
          message:
            "El entrenamiento se guardo, pero no se pudo avanzar el ciclo del plan",
        });
      }
    }
    await clearCompletedTrainingDraft({
      ownerId: training.ownerId,
      startedById: req.user.id,
      trainingId: training._id,
    });
    await queueAthleteMetricsRefresh(training.ownerId, training.date);
    const responseBody = training.toObject();
    if (registrationWarnings.length) {
      responseBody.registrationWarnings = registrationWarnings;
    }
    res.status(201).json(responseBody);
  } catch (err) {
    next(err);
  }
});

router.patch(
  "/:id/duration",
  authorizeRoles("Admin"),
  async (req, res, next) => {
    try {
      const durationSeconds = Number(req.body.durationSeconds);
      if (
        !Number.isInteger(durationSeconds) ||
        durationSeconds < 0 ||
        durationSeconds > 86400
      ) {
        return res.status(400).json({
          error: "La duración debe estar entre 0 y 86400 segundos",
        });
      }
      const current = await Training.findById(
        req.params.id,
        "ownerId date sessionType supervisedBy",
      ).lean();
      if (!current) return res.status(404).json({ error: "Not found" });
      if (!(await canMutateTraining(req, current))) {
        return res.status(403).json({ error: "No autorizado" });
      }
      const training = await Training.findByIdAndUpdate(
        req.params.id,
        { durationSeconds, durationOverrideSeconds: durationSeconds },
        { new: true, runValidators: true },
      );
      await queueAthleteMetricsRefresh(current.ownerId, current.date);
      res.json(training);
    } catch (err) {
      next(err);
    }
  },
);

// PATCH /api/trainings/:id/exercises/:exerciseId/config
// Corrección administrativa de la interpretación de carga de un registro histórico.
router.patch(
  "/:id/exercises/:exerciseId/config",
  authorizeRoles("Admin"),
  async (req, res, next) => {
    try {
      const training = await Training.findById(req.params.id);
      if (!training) return res.status(404).json({ error: "No encontrado" });
      if (!(await ensureCanAccessOwner(req, training.ownerId))) {
        return res.status(403).json({ error: "No autorizado" });
      }

      const requestedExerciseIndex = Number(req.body?.exerciseIndex);
      const hasRequestedExerciseIndex = Number.isInteger(requestedExerciseIndex);
      const indexedExercise = hasRequestedExerciseIndex
        ? training.exercises[requestedExerciseIndex]
        : null;
      const exerciseIndex =
        indexedExercise &&
        String(indexedExercise.exerciseId || "") === String(req.params.exerciseId)
          ? requestedExerciseIndex
          : training.exercises.findIndex(
              (exercise) =>
                String(exercise.exerciseId || "") ===
                String(req.params.exerciseId),
            );
      if (exerciseIndex < 0) {
        return res.status(404).json({
          error: "El ejercicio no pertenece a este entrenamiento",
        });
      }

      const exercise = training.exercises[exerciseIndex];
      const config = normalizeHistoricalExerciseConfig(req.body, exercise);
      const valueEdits = normalizeHistoricalValueEdits(req.body.values);
      Object.assign(exercise, config);
      applyTrainingValueEdits(exercise, valueEdits);
      training.markModified("exercises");

      const loadMetrics = getTrainingLoadMetrics(training.exercises);
      training.totalVolume = loadMetrics.recordedKg;
      training.volumeBreakdown = loadMetrics;
      await training.save();
      await queueAthleteMetricsRefresh(training.ownerId, training.date);

      res.set("Cache-Control", "private, no-store");
      res.json({
        trainingId: training.id,
        date: training.date,
        routineName: training.routineName,
        exercise,
        historyValuesUpdated: valueEdits.length,
        totalVolume: training.totalVolume,
        volumeBreakdown: training.volumeBreakdown,
      });
    } catch (err) {
      next(err);
    }
  },
);

// PUT /api/trainings/:id
router.put("/:id", async (req, res, next) => {
  try {
    const payload = { ...req.body };
    const current = await Training.findById(req.params.id).lean();
    if (!current) return res.status(404).json({ error: "Not found" });
    if (!(await canMutateTraining(req, current))) {
      return res.status(403).json({ error: "No autorizado" });
    }
    const replacement = payload.replacement;
    const edit = payload.edit;
    const write = replacement ?? edit;
    delete payload.replacement;
    delete payload.edit;
    delete payload.replacementReceipt;
    delete payload.editReceipt;
    const requestId = String(write?.requestId || "").trim();
    if (
      (replacement && edit) ||
      (write && (!requestId || !Object.hasOwn(write, "expectedUpdatedAt")))
    ) {
      return res.status(400).json({
        error: "Identificador o versión del cambio inválidos",
      });
    }
    const receiptField = replacement ? "replacementReceipt" : "editReceipt";
    const sendWriteReplay = (training) => {
      if (replacement) {
        return sendTrainingReplay(res, training, req.user.id, requestId);
      }
      return res.set("Idempotent-Replay", "true").status(200).json(training);
    };
    if (matchesTrainingWrite(current[receiptField], requestId, req.user.id)) {
      return sendWriteReplay(current);
    }
    delete payload._id;
    delete payload.id;
    delete payload.durationOverrideSeconds;
    payload.ownerId = current.ownerId || req.user.id;
    payload.sessionType = current.sessionType || "personal";
    payload.startedBy = current.startedBy || current.ownerId || req.user.id;
    payload.supervisedBy = current.supervisedBy || null;
    const normalizedDate = normalizeTrainingDateKey(
      payload.date || current.date,
    );
    if (!normalizedDate) {
      return res.status(400).json({
        error: "La fecha del entrenamiento no es valida",
        code: "INVALID_TRAINING_DATE",
      });
    }
    payload.date = normalizedDate;
    payload.routineId ??= current.routineId;
    const registrationChanged =
      payload.date !== current.date || payload.routineId !== current.routineId;
    if (requestId) {
      const currentVersion = current.updatedAt?.toISOString() || null;
      if (
        (replacement && registrationChanged) ||
        currentVersion !== write.expectedUpdatedAt
      ) {
        return sendTrainingVersionConflict(res, Boolean(replacement));
      }
      payload[receiptField] = {
        requestId,
        startedById: req.user.id,
      };
    }
    if (registrationChanged) {
      const duplicate = await findDuplicateRegistration(payload, req.params.id);
      if (duplicate) return await sendDuplicateRegistration(req, res, duplicate);
    }
    payload.trainingPlanId = current.trainingPlanId;
    payload.trainingPlanSlotId = current.trainingPlanSlotId;
    payload.scheduleOverride = current.scheduleOverride?.acknowledged
      ? { ...current.scheduleOverride, actualDate: payload.date }
      : current.scheduleOverride;
    payload.registrationKey = buildTrainingRegistrationKey({
      ownerId: current.ownerId,
      date: payload.date,
      routineId: payload.routineId || current.routineId,
    });
    payload.progressScopeId = await resolveTrainingProgressScope(
      req,
      payload,
      current,
    );
    payload.exercises = normalizeExerciseOrders(
      await enrichTrainingExercises(payload.exercises),
    );
    payload.orderSignature =
      String(payload.orderSignature || "").trim() ||
      buildOrderSignature(payload.exercises);
    if (edit) {
      for (const field of [
        "timeEvents",
        "durationSeconds",
        "exerciseDurations",
        "workSeconds",
        "restSeconds",
        "preparationSeconds",
        "pauseSeconds",
      ]) {
        delete payload[field];
      }
    } else {
      payload.timeEvents = normalizeTimeEvents(payload.timeEvents);
      const timingSummary = calculateTimingSummary(payload.timeEvents);
      if (current.durationOverrideSeconds != null) {
        payload.durationOverrideSeconds = current.durationOverrideSeconds;
        payload.durationSeconds = current.durationOverrideSeconds;
      } else if (payload.timeEvents.length > 0) {
        payload.durationSeconds = timingSummary.durationSeconds;
        payload.exerciseDurations = timingSummary.exerciseDurations;
      }
      payload.workSeconds = timingSummary.workSeconds;
      payload.restSeconds = timingSummary.restSeconds;
      payload.preparationSeconds = timingSummary.preparationSeconds;
      payload.pauseSeconds = timingSummary.pauseSeconds;
    }
    const submission = validateTrainingSubmission({
      date: payload.date,
      exercises: payload.exercises,
      previousExercises: replacement ? [] : current.exercises || [],
    });
    if (!submission.ok) {
      return res.status(submission.status).json({
        error: submission.error,
        code: submission.code,
      });
    }
    payload.exercises = submission.exercises;
    const loadMetrics = submission.loadMetrics;
    payload.totalVolume = loadMetrics.recordedKg;
    payload.volumeBreakdown = loadMetrics;
    const filter = { _id: req.params.id };
    if (requestId) filter.updatedAt = current.updatedAt || null;
    let updated;
    try {
      updated = await Training.findOneAndUpdate(filter, payload, {
        new: true,
        runValidators: true,
      });
    } catch (error) {
      if (error?.code === 11000) {
        const duplicate = await findDuplicateRegistration(payload, req.params.id);
        if (duplicate) return await sendDuplicateRegistration(req, res, duplicate);
      }
      throw error;
    }
    if (!updated) {
      if (requestId) {
        const saved = await Training.findById(req.params.id).lean();
        if (matchesTrainingWrite(saved?.[receiptField], requestId, req.user.id)) {
          return sendWriteReplay(saved);
        }
        return sendTrainingVersionConflict(res, Boolean(replacement));
      }
      return res.status(404).json({ error: "Not found" });
    }
    if (replacement && requestId) {
      await clearCompletedTrainingDraft({
        ownerId: updated.ownerId,
        startedById: req.user.id,
        trainingId: requestId,
      });
    }
    await Promise.all(
      [...new Set([current.date, updated.date].filter(Boolean))].map((date) =>
        queueAthleteMetricsRefresh(updated.ownerId, date),
      ),
    );
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

router.delete("/:id", async (req, res, next) => {
  try {
    const current = await Training.findById(req.params.id).lean();
    if (!current) return res.status(404).json({ error: "Not found" });
    if (!(await canMutateTraining(req, current))) {
      return res.status(403).json({ error: "No autorizado" });
    }
    const dbSession = await Training.startSession();
    let deletedSessions = 0;
    try {
      await dbSession.withTransaction(async () => {
        const sessionResult = await Session.deleteMany(
          { trainingId: String(current._id) },
          { session: dbSession },
        );
        deletedSessions = sessionResult.deletedCount;
        await Training.deleteOne(
          { _id: current._id, ownerId: current.ownerId },
          { session: dbSession },
        );
      });
    } finally {
      await dbSession.endSession();
    }
    await queueAthleteMetricsRefresh(current.ownerId, current.date);
    res.json({ ok: true, deletedSessions });
  } catch (err) {
    next(err);
  }
});

export default router;
