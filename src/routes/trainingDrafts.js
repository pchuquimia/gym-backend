import { Router } from "express";
import { ensureCanAccessOwner, protect } from "../middleware/authMiddleware.js";
import TrainingDraft from "../models/TrainingDraft.js";
import Training from "../models/Training.js";
import { validateTrainingDraftSnapshot } from "../utils/trainingDraft.js";

const router = Router();
const DRAFT_TTL_MS = 14 * 24 * 60 * 60 * 1000;

router.use(protect);

const resolveOwnerId = async (req, value) => {
  const ownerId = String(value || req.user.id).trim();
  if (!(await ensureCanAccessOwner(req, ownerId))) {
    const error = new Error("No autorizado para acceder a este borrador");
    error.statusCode = 403;
    throw error;
  }
  return ownerId;
};

const addExpectedVersion = (filter, value) => {
  if (value === undefined) return;
  if (value === null || value === "") {
    filter.updatedAt = null;
    return;
  }
  const version = new Date(typeof value === "string" ? value : NaN);
  if (Number.isNaN(version.getTime())) {
    const error = new Error("La versión del borrador no es válida");
    error.statusCode = 400;
    throw error;
  }
  filter.updatedAt = version;
};

// Conflict resolution may rotate the idempotency key on one device.
// A stale continuation can also point to the saved session as a replacement.
const wasSaved = (ownerId, actor, snapshot) => {
  const id = snapshot?.trainingRequestId;
  if (typeof id !== "string" || !id) return false;
  const actorFilter = ownerId === actor ? { $in: [actor, null] } : actor;
  const alternatives = [
    { _id: id, startedBy: actorFilter },
    { "replacementReceipt.requestId": id, "replacementReceipt.startedById": actor },
  ];
  const start = Array.isArray(snapshot.timeEvents)
    ? snapshot.timeEvents.find(event => event?.type === "session_start")?.at
    : snapshot.startedAt;
  if (typeof start === "string" &&
      Number.isFinite(Date.parse(start)) && typeof snapshot.selectedRoutineId === "string" &&
      typeof snapshot.sessionDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(snapshot.sessionDate)) {
    alternatives.push({
      startedBy: actorFilter,
      date: snapshot.sessionDate,
      routineId: snapshot.selectedRoutineId,
      timeEvents: { $elemMatch: { type: "session_start", at: start } },
    });
  }
  return Training.exists({ ownerId, $or: alternatives });
};

router.get("/active", async (req, res, next) => {
  try {
    const ownerId = await resolveOwnerId(req, req.query.ownerId);
    const draft = await TrainingDraft.findOne({
      ownerId,
      startedById: req.user.id,
    })
      .select(
        "ownerId startedById trainingRequestId routineId sessionDate snapshot updatedAt expiresAt",
      )
      .lean();
    res.set("Cache-Control", "private, no-store");
    const local = req.query.localRequestId;
    const [remoteSaved, localSaved] = await Promise.all([
      wasSaved(ownerId, req.user.id, draft?.snapshot),
      wasSaved(ownerId, req.user.id, {
        trainingRequestId: local,
        selectedRoutineId: req.query.routineId,
        sessionDate: req.query.sessionDate,
        startedAt: req.query.startedAt,
      }),
    ]);
    if (remoteSaved) {
      await TrainingDraft.deleteOne({
        _id: draft._id,
        trainingRequestId: draft.trainingRequestId,
        updatedAt: draft.updatedAt,
      });
    }
    res.json({
      draft: remoteSaved ? null : draft || null,
      ...(localSaved ? { completedRequestId: local } : {}),
    });
  } catch (error) {
    next(error);
  }
});

router.put("/active", async (req, res, next) => {
  try {
    const ownerId = await resolveOwnerId(req, req.body?.ownerId);
    const validation = validateTrainingDraftSnapshot(req.body?.snapshot);
    if (!validation.ok) {
      return res.status(400).json({
        error: validation.error,
        code: "INVALID_TRAINING_DRAFT",
      });
    }

    const snapshot = {
      ...validation.snapshot,
      ownerId,
      startedById: req.user.id,
    };
    const trainingRequestId = String(snapshot.trainingRequestId).trim();
    // An older tab may still run its autosave timer after another tab finishes.
    if (await wasSaved(ownerId, req.user.id, snapshot)) {
      return res.status(409).json({
        code: "TRAINING_ALREADY_COMPLETED",
        error: "Este entrenamiento ya se guard\u00f3.",
      });
    }
    const routineId = String(snapshot.selectedRoutineId).trim();
    const sessionDate = String(snapshot.sessionDate || "").slice(0, 10);
    const expiresAt = new Date(Date.now() + DRAFT_TTL_MS);
    const capturedAt = Number(snapshot.lastUpdate);
    const filter = { ownerId, startedById: req.user.id };
    addExpectedVersion(filter, req.body?.expectedUpdatedAt);
    if (Number.isFinite(capturedAt) && capturedAt > 0) {
      snapshot.lastUpdate = capturedAt;
      filter.$or = [
        { "snapshot.lastUpdate": { $lte: capturedAt } },
        { "snapshot.lastUpdate": { $exists: false } },
      ];
    }
    const update = {
      $set: { trainingRequestId, routineId, sessionDate, snapshot, expiresAt },
    };
    const options = {
      new: true,
      runValidators: true,
      setDefaultsOnInsert: true,
    };
    const canInsert = !req.body?.expectedUpdatedAt;
    let draft;
    try {
      draft = await TrainingDraft.findOneAndUpdate(filter, update, {
        ...options,
        upsert: canInsert,
      }).lean();
    } catch (error) {
      if (error?.code !== 11000) throw error;
      // A different save may have inserted the draft before this upsert.
      draft = await TrainingDraft.findOneAndUpdate(
        filter,
        update,
        options,
      ).lean();
    }
    if (!draft) {
      return res.status(409).json({
        error: "El borrador de la cuenta cambió",
        code: "STALE_TRAINING_DRAFT",
      });
    }

    res.set("Cache-Control", "private, no-store");
    res.json({
      draft: {
        trainingRequestId: draft.trainingRequestId,
        routineId: draft.routineId,
        sessionDate: draft.sessionDate,
        updatedAt: draft.updatedAt,
        expiresAt: draft.expiresAt,
      },
    });
  } catch (error) {
    next(error);
  }
});

router.delete("/active", async (req, res, next) => {
  try {
    const ownerId = await resolveOwnerId(
      req,
      req.body?.ownerId || req.query.ownerId,
    );
    const trainingRequestId = String(req.query.trainingRequestId || "").trim();
    const filter = {
      ownerId,
      startedById: req.user.id,
      ...(trainingRequestId ? { trainingRequestId } : {}),
    };
    addExpectedVersion(filter, req.query.expectedUpdatedAt);
    await TrainingDraft.deleteOne(filter);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

export default router;
