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
    if (
      draft &&
      (await Training.exists({
        ownerId,
        $or: [
          { _id: draft.trainingRequestId, startedBy: req.user.id },
          {
            "replacementReceipt.requestId": draft.trainingRequestId,
            "replacementReceipt.startedById": req.user.id,
          },
        ],
      }))
    ) {
      await TrainingDraft.deleteOne({
        _id: draft._id,
        trainingRequestId: draft.trainingRequestId,
      });
      return res.json({ draft: null });
    }
    res.json({ draft: draft || null });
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
