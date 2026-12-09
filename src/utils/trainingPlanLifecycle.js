import Routine from "../models/Routine.js";
import TrainingPlan from "../models/TrainingPlan.js";

import { persistPlanStatus } from "../services/trainingPlanTransactionService.js";
import { trainingPlanDayBoundary } from "./trainingPlanDate.js";

const setPlanRoutineAvailability = (planIds, isAvailable) => {
  if (!planIds.length) return Promise.resolve();
  return Routine.updateMany(
    { trainingPlanId: { $in: planIds } },
    {
      $set: {
        isArchived: !isAvailable,
        isAvailableForTraining: isAvailable,
      },
    },
  );
};

export const classifyTrainingPlanLifecycleCandidates = (plans, today) => {
  const boundary = new Date(today).getTime();
  const candidates = Array.isArray(plans) ? plans : [];
  const expired = candidates.filter(
    (plan) =>
      plan.status === "active" &&
      plan.endDate &&
      new Date(plan.endDate).getTime() < boundary,
  );
  const missed = candidates.filter(
    (plan) =>
      plan.status === "scheduled" &&
      plan.endDate &&
      new Date(plan.endDate).getTime() < boundary,
  );
  const duePlans = candidates
    .filter(
      (plan) =>
        plan.status === "scheduled" &&
        plan.startDate &&
        plan.endDate &&
        new Date(plan.startDate).getTime() <= boundary &&
        new Date(plan.endDate).getTime() >= boundary,
    )
    .sort((left, right) => {
      const startDifference =
        new Date(right.startDate).getTime() -
        new Date(left.startDate).getTime();
      if (startDifference) return startDifference;
      return (
        new Date(right.updatedAt || 0).getTime() -
        new Date(left.updatedAt || 0).getTime()
      );
    });
  return { expired, missed, duePlans };
};

export async function syncTrainingPlanLifecycle(athleteId) {
  if (!athleteId) return false;
  const today = trainingPlanDayBoundary();

  const candidates = await TrainingPlan.find(
    { athleteId, status: { $in: ["active", "scheduled"] } },
    "_id coachId status startDate endDate updatedAt",
  ).lean();
  const { expired, missed, duePlans } = classifyTrainingPlanLifecycleCandidates(
    candidates,
    today,
  );
  const expiredIds = expired.map((plan) => String(plan._id));
  if (expiredIds.length) {
    await Promise.all([
      TrainingPlan.updateMany(
        { _id: { $in: expiredIds }, status: "active" },
        { $set: { status: "completed" } },
      ),
      setPlanRoutineAvailability(expiredIds, false),
    ]);
  }

  const missedIds = missed.map((plan) => String(plan._id));
  if (missedIds.length) {
    await Promise.all([
      TrainingPlan.updateMany(
        { _id: { $in: missedIds }, status: "scheduled" },
        { $set: { status: "expired" } },
      ),
      setPlanRoutineAvailability(missedIds, false),
    ]);
  }

  const nextPlan = duePlans[0];
  if (!nextPlan) return expiredIds.length > 0 || missedIds.length > 0;

  try {
    await persistPlanStatus({
      planId: nextPlan._id,
      athleteId,
      coachId: nextPlan.coachId,
      status: "active",
      expectedUpdatedAt: nextPlan.updatedAt,
    });
  } catch (error) {
    if (error.code !== "PLAN_CONCURRENT_UPDATE") throw error;
    return true;
  }

  const supersededIds = duePlans.slice(1).map((plan) => String(plan._id));
  if (supersededIds.length) {
    await TrainingPlan.updateMany(
      { _id: { $in: supersededIds }, status: "scheduled" },
      { $set: { status: "paused" } },
    );
  }
  return true;
}

export const isFuturePlan = (plan, now = new Date()) => {
  if (!plan?.startDate) return false;
  return new Date(plan.startDate).getTime() > trainingPlanDayBoundary(now).getTime();
};
