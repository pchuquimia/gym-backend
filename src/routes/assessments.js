import { Router } from "express";
import AthleteAssessment from "../models/AthleteAssessment.js";
import TrainingPlan from "../models/TrainingPlan.js";
import { ensureCanAccessOwner, protect } from "../middleware/authMiddleware.js";
import { bumpCacheVersion } from "../services/cacheService.js";
import CoachNotification from "../models/CoachNotification.js";
import CoachWorkflowSettings from "../models/CoachWorkflowSettings.js";
import { resolvePlanFollowUp } from "../utils/coachWorkflow.js";
import { trainingPlanDayBoundary } from "../utils/trainingPlanDate.js";
import { syncTrainingPlanLifecycle } from "../utils/trainingPlanLifecycle.js";

const router = Router();
router.use(protect);

router.get("/", async (req, res, next) => {
  try {
    const athleteId = String(req.query.athleteId || req.user.id);
    if (!(await ensureCanAccessOwner(req, athleteId))) {
      return res.status(403).json({ error: "No autorizado" });
    }
    const assessments = await AthleteAssessment.find({ athleteId })
      .sort({ dateKey: -1 })
      .limit(24)
      .lean();
    return res.json({ assessments });
  } catch (error) {
    return next(error);
  }
});

router.post("/final", async (req, res, next) => {
  try {
    const athleteId = String(req.body.athleteId || req.user.id);
    if (!(await ensureCanAccessOwner(req, athleteId))) {
      return res.status(403).json({ error: "No autorizado" });
    }
    if (athleteId !== String(req.user.id) || !req.user.assignedTrainerId) {
      return res.status(403).json({ error: "Solo el alumno vinculado puede enviar su evaluación." });
    }
    await syncTrainingPlanLifecycle(athleteId);
    const plan = await TrainingPlan.findOne({
      _id: String(req.body.planId || ""),
      athleteId,
      coachId: String(req.user.assignedTrainerId),
    }).lean();
    if (!plan) return res.status(404).json({ error: "Plan no encontrado" });
    const settings = await CoachWorkflowSettings.findOne({ coachId: plan.coachId }).lean();
    if (plan.status !== "completed" || !resolvePlanFollowUp(plan, settings).finalEvaluation.enabled) {
      return res.status(409).json({ error: "La evaluación se habilita al completar el plan y si tu coach la asignó." });
    }
    const progress = Number(req.body.answers?.progress);
    const goalReached = String(req.body.answers?.goalReached || "");
    if (!Number.isInteger(progress) || progress < 1 || progress > 5) {
      return res.status(400).json({ error: "Califica tu progreso" });
    }
    if (!["yes", "partly", "no"].includes(goalReached)) {
      return res
        .status(400)
        .json({ error: "Indica cómo avanzaste hacia tu objetivo" });
    }
    const existingAssessment = await AthleteAssessment.exists({
      athleteId,
      planId: String(plan._id),
      type: "final",
    });
    const assessment = await AthleteAssessment.findOneAndUpdate(
      { athleteId, planId: String(plan._id), type: "final" },
      {
        $set: {
          coachId: String(plan.coachId),
          dateKey: trainingPlanDayBoundary().toISOString().slice(0, 10),
          answers: {
            progress,
            goalReached,
            pain: String(req.body.answers?.pain || "")
              .trim()
              .slice(0, 500),
            feedback: String(req.body.answers?.feedback || "")
              .trim()
              .slice(0, 1000),
            availabilityChanged: Boolean(req.body.answers?.availabilityChanged),
          },
          submittedBy: req.user.id,
        },
      },
      {
        new: true,
        upsert: true,
        runValidators: true,
        setDefaultsOnInsert: true,
      },
    ).lean();
    await bumpCacheVersion(`dashboard:${athleteId}`);
    if (!existingAssessment) {
      await CoachNotification.create({
        coachId: String(plan.coachId),
        athleteId,
        entityId: String(assessment._id),
        type: "final_assessment_submitted",
        title: "Evaluación final recibida",
        message: `${req.user.name || "Tu alumno"} completó la evaluación de ${plan.name}.`,
      }).catch(() => {});
    }
    return res.status(201).json({ assessment });
  } catch (error) {
    return next(error);
  }
});

export default router;
