import { Router } from "express";
import { createHash } from "node:crypto";
import { ensureCanAccessOwner, protect } from "../middleware/authMiddleware.js";
import Routine from "../models/Routine.js";
import Training from "../models/Training.js";
import TrainingPlan from "../models/TrainingPlan.js";
import PlanTemplate from "../models/PlanTemplate.js";
import {
  isFuturePlan,
  syncTrainingPlanLifecycle,
} from "../utils/trainingPlanLifecycle.js";
import { extendTrainingPlanInPlace } from "../services/trainingPlanExtensionService.js";
import { persistPlanStatus } from "../services/trainingPlanTransactionService.js";
import { parseTrainingPlanDate, trainingPlanDayBoundary } from "../utils/trainingPlanDate.js";

const router = Router();

router.use(protect);

const getVisibleTemplate = async (req, id) => {
  if (!id) return null;
  return PlanTemplate.findOne({
    _id: String(id),
    ownerId: req.user.id,
    visibility: "private",
    isArchived: { $ne: true },
  }).lean();
};

const normalizeSchedule = (value, scheduleMode = "fixed") => {
  const sequential = scheduleMode !== "fixed";
  if (
    !Array.isArray(value) ||
    (sequential ? value.length < 2 || value.length > 28 : value.length !== 7)
  ) {
    return null;
  }
  let trainingOrder = 0;
  const days = value.map((day, index) => {
    const dayIndex = Number(day.dayIndex);
    const type = ["training", "rest", "recovery"].includes(day.type)
      ? day.type
      : "training";
    if (type === "training") trainingOrder += 1;
    return {
      slotId: String(day.slotId || `slot_${dayIndex || index + 1}`),
      order: type === "training" ? trainingOrder : index + 1,
      dayIndex,
      type,
      focus: type === "training" ? String(day.focus || "").trim() : "",
      sourceRoutineId: day.sourceRoutineId || null,
      routineId: day.routineId || null,
    };
  });
  const indexes = new Set(days.map((day) => day.dayIndex));
  return indexes.size === days.length &&
    [...indexes].every((index) => index >= 1 && index <= days.length)
    ? days.sort((a, b) => a.dayIndex - b.dayIndex)
    : null;
};

const readPlanPayload = (body, currentPlan = null) => {
  const scheduleMode = [
    "fixed",
    "flexible_guided",
    "sequential_cycle",
  ].includes(body.scheduleMode)
    ? body.scheduleMode
    : "fixed";
  const weeklySchedule = normalizeSchedule(body.weeklySchedule, scheduleMode);
  const durationWeeks = Number(body.durationWeeks);
  const startDate = parseTrainingPlanDate(body.startDate);
  const name = String(body.name || "").trim();
  const notes = String(body.notes || "").trim();
  if (
    !weeklySchedule ||
    !weeklySchedule.some((day) => day.type === "training")
  ) {
    return { error: "Configura una semana con al menos un entrenamiento" };
  }
  if (!name || name.length > 100)
    return { error: "Ingresa un nombre para el plan" };
  if (
    !Number.isInteger(durationWeeks) ||
    durationWeeks < 1 ||
    durationWeeks > Math.max(52, Number(currentPlan?.durationWeeks || 0))
  ) {
    return { error: "La duracion debe ser de 1 a 52 semanas" };
  }
  if (!startDate) {
    return { error: "Selecciona una fecha de inicio válida" };
  }
  if (notes.length > 1000) {
    return { error: "Las notas admiten hasta 1.000 caracteres" };
  }
  const resetSlots = new Set(
    currentPlan?.status === "draft" && Array.isArray(body.resetRoutineSlots)
      ? body.resetRoutineSlots
      : [],
  );
  const previousSlots = new Map(
    (currentPlan?.weeklySchedule || []).map((day) => [day.slotId, day]),
  );
  return {
    value: {
      name,
      level: ["beginner", "intermediate", "advanced"].includes(body.level)
        ? body.level
        : "beginner",
      goal: String(body.goal || "General").trim(),
      durationWeeks,
      startDate,
      scheduleMode,
      notes,
      weeklySchedule: weeklySchedule.map((day) => {
        const previous = resetSlots.has(day.slotId) ? null : previousSlots.get(day.slotId);
        return {
          ...day,
          routineId:
            day.type === "training" ? previous?.routineId || null : null,
          sourceRoutineId:
            day.type === "training" ? previous?.sourceRoutineId || null : null,
        };
      }),
    },
  };
};

router.get("/", async (req, res, next) => {
  try {
    const athleteId = String(req.query.athleteId || req.user.id).trim();
    if (
      (req.user.role !== "Admin" || req.user.isDemo) &&
      !(await ensureCanAccessOwner(req, athleteId))
    ) {
      return res
        .status(403)
        .json({ error: "No autorizado para consultar este plan" });
    }
    await syncTrainingPlanLifecycle(athleteId);
    const filter = { athleteId };
    if (req.user.role === "Entrenador") {
      filter.coachId =
        athleteId === String(req.user.id) ? null : String(req.user.id);
    }
    if (
      req.user.role === "Cliente" &&
      req.user.trainingMode === "coach_managed"
    ) {
      filter.$or = [
        { status: { $in: ["active", "completed", "expired"] } },
        { status: "scheduled", coachId: String(req.user.assignedTrainerId || "") },
      ];
    }
    const plans = await TrainingPlan.find(filter)
      .sort({ status: 1, updatedAt: -1 })
      .lean();
    const routineIds = Array.from(
      new Set(
        plans.flatMap((plan) =>
          (plan.weeklySchedule || [])
            .filter((day) => day.type === "training" && day.routineId)
            .map((day) => String(day.routineId)),
        ),
      ),
    );
    const routineNames = new Map(
      (await Routine.find({ _id: { $in: routineIds }, ownerId: athleteId }, "name").lean())
        .map((routine) => [String(routine._id), routine.name]),
    );
    const plansWithIntegrity = plans.map((plan) => {
      const trainingDays = (plan.weeklySchedule || []).filter(
        (day) => day.type === "training",
      );
      const missingSlots = trainingDays
        .filter(
          (day) =>
            !day.routineId || !routineNames.has(String(day.routineId)),
        )
        .map((day) => ({
          slotId: day.slotId,
          dayIndex: day.dayIndex,
          focus: day.focus,
          routineId: day.routineId || null,
        }));
      return {
        ...plan,
        weeklySchedule: (plan.weeklySchedule || []).map((day) => ({
          ...day,
          routineName: routineNames.get(String(day.routineId)) || undefined,
        })),
        integrity: {
          valid: missingSlots.length === 0,
          configured: trainingDays.length - missingSlots.length,
          required: trainingDays.length,
          missingSlots,
        },
      };
    });
    res.set("Cache-Control", "private, no-store");
    res.json(plansWithIntegrity);
  } catch (err) {
    next(err);
  }
});

router.post("/", async (req, res, next) => {
  try {
    if (req.user.role === "Entrenador") {
      return res.status(403).json({
        error: "Los coaches crean plantillas y las asignan desde Mis atletas",
      });
    }
    if (
      req.user.role === "Cliente" &&
      req.user.trainingMode === "coach_managed"
    ) {
      return res
        .status(403)
        .json({ error: "Tu coach administra tu planificación" });
    }
    const requestId = req.body.requestId;
    if (
      requestId !== undefined &&
      (typeof requestId !== "string" || !/^[\da-f]{32}$/.test(requestId))
    ) {
      return res.status(400).json({ error: "Solicitud de planificación inválida" });
    }
    // The same athlete and request use the same MongoDB id, even across retries.
    const planId = requestId
      ? createHash("sha256").update(JSON.stringify([req.user.id, requestId])).digest("hex").slice(0, 24)
      : null;
    const findReplay = () => TrainingPlan.findOne({ _id: planId, athleteId: req.user.id, coachId: null });
    if (planId) {
      const existing = await findReplay();
      if (existing) return res.json(existing);
    }

    const parsed = readPlanPayload(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    if (planId && parsed.value.startDate < trainingPlanDayBoundary()) {
      return res.status(400).json({ error: "Elige hoy o una fecha futura." });
    }
    const template = await getVisibleTemplate(req, req.body.planTemplateId);
    if (req.body.planTemplateId && !template) {
      return res.status(400).json({ error: "Plantilla no disponible" });
    }
    const plan = await TrainingPlan.create({
      ...(planId ? { _id: planId } : {}),
      ...parsed.value,
      athleteId: req.user.id,
      createdById: req.user.id,
      coachId: null,
      status: "draft",
      planTemplateId: template?._id || null,
      planTemplateVersion: template?.version || null,
      planTemplateSnapshot: template
        ? { name: template.name, version: template.version }
        : undefined,
    }).catch(async (error) => {
      if (!planId || error.code !== 11000) throw error;
      const existing = await findReplay();
      if (!existing) throw error;
      return existing;
    });
    res.status(201).json(plan);
  } catch (err) {
    next(err);
  }
});

router.post("/:id/extend", async (req, res, next) => {
  try {
    if (
      req.user.role === "Cliente" &&
      req.user.trainingMode === "coach_managed"
    ) {
      return res
        .status(403)
        .json({ error: "Tu coach administra tu planificación" });
    }
    await syncTrainingPlanLifecycle(req.user.id);
    const plan = await extendTrainingPlanInPlace({
      planId: req.params.id,
      athleteId: req.user.id,
      additionalWeeks: req.body.additionalWeeks ?? req.body.durationWeeks,
      expectedUpdatedAt: req.body.expectedUpdatedAt,
      expectedEndDate: req.body.expectedEndDate,
    });
    res.json(plan);
  } catch (err) {
    next(err);
  }
});

router.post("/:id/slots/:slotId/routine", async (req, res, next) => {
  try {
    const plan = await TrainingPlan.findOne({
      _id: req.params.id,
      athleteId: req.user.id,
      coachId: null,
      status: { $in: ["draft", "scheduled", "active", "paused"] },
    });
    if (!plan) {
      return res.status(404).json({ error: "Plan editable no encontrado" });
    }
    const slot = plan.weeklySchedule.find(
      (day) => day.slotId === req.params.slotId && day.type === "training",
    );
    if (!slot) {
      return res
        .status(404)
        .json({ error: "Bloque de entrenamiento no encontrado" });
    }
    const routine = await Routine.findOne({
      _id: String(req.body.routineId || ""),
      ownerId: req.user.id,
      $or: [
        { isArchived: { $ne: true } },
        { trainingPlanId: String(plan._id) },
      ],
    }).lean();
    if (!routine) {
      return res.status(404).json({ error: "Rutina no encontrada" });
    }
    slot.routineId = routine._id;
    slot.sourceRoutineId = routine.sourceRoutineId || routine._id;
    await plan.save();
    res.json(plan);
  } catch (err) {
    next(err);
  }
});

router.post("/:id/cycle/advance", async (req, res, next) => {
  try {
    const plan = await TrainingPlan.findOne({
      _id: req.params.id,
      athleteId: req.user.id,
      status: "active",
      scheduleMode: { $in: ["flexible_guided", "sequential_cycle"] },
    });
    if (!plan)
      return res.status(404).json({ error: "Ciclo activo no encontrado" });
    const schedule = plan.weeklySchedule || [];
    const currentIndex = Number(plan.cycleProgress?.currentIndex || 0);
    const current = schedule[currentIndex];
    if (!current || current.type === "training") {
      return res.status(409).json({
        error: "Completa el entrenamiento actual para avanzar el ciclo",
      });
    }
    const nextIndex = (currentIndex + 1) % schedule.length;
    plan.cycleProgress = plan.cycleProgress || {};
    plan.cycleProgress.currentIndex = nextIndex;
    plan.cycleProgress.completedCycles =
      Number(plan.cycleProgress.completedCycles || 0) +
      (nextIndex === 0 ? 1 : 0);
    plan.cycleProgress.lastAdvancedAt = new Date();
    await plan.save();
    res.json(plan);
  } catch (err) {
    next(err);
  }
});

router.put("/:id", async (req, res, next) => {
  try {
    const plan = await TrainingPlan.findOne({
      _id: req.params.id,
      athleteId: req.user.id,
      coachId: null,
    });
    if (!plan) return res.status(404).json({ error: "Plan no encontrado" });
    if (["completed", "expired", "cancelled"].includes(plan.status)) {
      return res.status(409).json({
        error: "Las planificaciones finalizadas no se pueden editar",
      });
    }
    if (
      req.body.expectedUpdatedAt &&
      new Date(req.body.expectedUpdatedAt).getTime() !== plan.updatedAt.getTime()
    ) {
      return res.status(409).json({
        code: "PLAN_CONCURRENT_UPDATE",
        error: "El plan cambió en la cuenta. Reintenta para recuperar la versión actual.",
      });
    }
    const parsed = readPlanPayload(req.body, plan);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    Object.assign(plan, parsed.value);
    if (
      plan.status === "active" &&
      plan.weeklySchedule.some(
        (day) => day.type === "training" && !day.routineId,
      )
    ) {
      plan.status = "draft";
    }
    await plan.save();
    if (plan.status === "active" && isFuturePlan(plan)) {
      plan.status = "scheduled";
      await plan.save();
    }
    const selectedRoutineIds = plan.weeklySchedule
      .map((day) => day.routineId)
      .filter(Boolean);
    await Promise.all([
      Routine.updateMany(
        {
          ownerId: req.user.id,
          trainingPlanId: String(plan._id),
          _id: { $in: selectedRoutineIds },
        },
        {
          $set: {
            isArchived: plan.status !== "active",
            isAvailableForTraining: plan.status === "active",
          },
        },
      ),
      Routine.updateMany(
        {
          ownerId: req.user.id,
          trainingPlanId: String(plan._id),
          _id: { $nin: selectedRoutineIds },
        },
        { $set: { isArchived: true, isAvailableForTraining: false } },
      ),
    ]);
    res.json(plan);
  } catch (err) {
    next(err);
  }
});

router.patch("/:id/status", async (req, res, next) => {
  try {
    const status = String(req.body.status || "");
    if (!["active", "paused", "completed", "cancelled"].includes(status)) {
      return res.status(400).json({ error: "Estado de plan no valido" });
    }
    const plan = await TrainingPlan.findOne({
      _id: req.params.id,
      athleteId: req.user.id,
    });
    if (!plan) return res.status(404).json({ error: "Plan no encontrado" });
    if (
      plan.coachId ||
      (req.user.role === "Cliente" && req.user.trainingMode === "coach_managed")
    ) {
      return res.status(403).json({
        error: "Solo puedes cambiar el estado de una planificación personal",
      });
    }
    const allowedTransitions = {
      draft: ["active", "cancelled"],
      scheduled: ["active", "paused", "cancelled"],
      active: ["paused", "completed", "cancelled"],
      paused: ["active", "completed", "cancelled"],
      completed: [],
      expired: [],
      cancelled: [],
    };
    if (
      status !== plan.status &&
      !allowedTransitions[plan.status]?.includes(status)
    ) {
      return res.status(409).json({
        error: "La planificacion ya no admite ese cambio de estado",
      });
    }
    const nextStatus =
      status === "active" && isFuturePlan(plan) ? "scheduled" : status;
    if (status === "active" && plan.endDate < trainingPlanDayBoundary()) {
      return res.status(409).json({ error: "La planificación venció. Revisa sus fechas antes de activarla." });
    }
    const routineIds = (plan.weeklySchedule || [])
      .filter((day) => day.type === "training")
      .map((day) => day.routineId);
    if (
      ["active", "scheduled"].includes(nextStatus) &&
      routineIds.some((id) => !id)
    ) {
      return res
        .status(409)
        .json({ error: "Completa todas las rutinas antes de activar el plan" });
    }
    if (["active", "scheduled"].includes(nextStatus)) {
      const validRoutines = await Routine.find(
        {
          _id: { $in: routineIds },
          ownerId: req.user.id,
          $or: [
            { isArchived: { $ne: true } },
            { trainingPlanId: String(plan._id) },
          ],
        },
        "_id",
      ).lean();
      const validRoutineIds = new Set(
        validRoutines.map((routine) => String(routine._id)),
      );
      const missingDays = (plan.weeklySchedule || []).filter(
        (day) =>
          day.type === "training" &&
          (!day.routineId || !validRoutineIds.has(String(day.routineId))),
      );
      if (missingDays.length) {
        return res.status(409).json({
          error: `Hay ${missingDays.length} ${missingDays.length === 1 ? "bloque sin una rutina disponible" : "bloques sin rutinas disponibles"}`,
          code: "PLAN_ROUTINES_MISSING",
          missingSlots: missingDays.map((day) => ({
            slotId: day.slotId,
            dayIndex: day.dayIndex,
            focus: day.focus,
          })),
        });
      }
    }
    const updatedPlan = await persistPlanStatus({
      planId: plan._id,
      athleteId: req.user.id,
      coachId: null,
      status: nextStatus,
      expectedUpdatedAt: plan.updatedAt,
    });
    res.json(updatedPlan);
  } catch (err) {
    next(err);
  }
});

router.delete("/:id", async (req, res, next) => {
  let dbSession;
  try {
    dbSession = await TrainingPlan.startSession();
    let affectedRoutines = 0;
    let disposition = "archived";
    let plan = null;
    await dbSession.withTransaction(async () => {
      plan = await TrainingPlan.findById(req.params.id).session(dbSession);
      if (!plan) {
        const error = new Error("Plan no encontrado");
        error.status = 404;
        throw error;
      }
      const isOwner = String(plan.athleteId) === String(req.user.id);
      const isSelfManagedPlan = !plan.coachId;
      if (
        req.user.role !== "Admin" &&
        (!isOwner ||
          !isSelfManagedPlan ||
          (req.user.role === "Cliente" &&
            req.user.trainingMode === "coach_managed"))
      ) {
        const error = new Error("No autorizado para eliminar este plan");
        error.status = 403;
        throw error;
      }

      const planId = String(plan._id);
      const hasTrainings = await Training.exists({
        ownerId: String(plan.athleteId),
        trainingPlanId: planId,
      }).session(dbSession);

      if (["draft", "cancelled"].includes(plan.status) && !hasTrainings) {
        const routineResult = await Routine.deleteMany(
          {
            ownerId: plan.athleteId,
            trainingPlanId: planId,
          },
          { session: dbSession },
        );
        affectedRoutines = routineResult.deletedCount;
        await plan.deleteOne({ session: dbSession });
        disposition = "deleted";
        return;
      }

      plan.status = "cancelled";
      await plan.save({ session: dbSession });
      const routineResult = await Routine.updateMany(
        {
          ownerId: plan.athleteId,
          trainingPlanId: planId,
        },
        {
          $set: {
            isArchived: true,
            isAvailableForTraining: false,
            archivedAt: new Date(),
            archiveReason: "plan_lifecycle",
          },
        },
        { session: dbSession, runValidators: true },
      );
      affectedRoutines = routineResult.modifiedCount;
    });
    res.json({
      ok: true,
      disposition,
      planId: String(plan._id),
      ...(disposition === "deleted"
        ? { deletedRoutines: affectedRoutines }
        : { archivedRoutines: affectedRoutines }),
    });
  } catch (err) {
    next(err);
  } finally {
    if (dbSession) await dbSession.endSession();
  }
});

export default router;
