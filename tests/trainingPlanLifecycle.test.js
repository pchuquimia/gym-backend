import { classifyTrainingPlanLifecycleCandidates, isFuturePlan } from "../src/utils/trainingPlanLifecycle.js";
import { trainingPlanDayBoundary } from "../src/utils/trainingPlanDate.js";

describe("training plan lifecycle", () => {
  test("mantiene el día vigente hasta la medianoche de Bolivia y detecta planes que nunca empezaron", () => {
    const plans = [
      { _id: "current", status: "active", endDate: "2026-12-09" },
      { _id: "tomorrow", status: "scheduled", startDate: "2026-12-10", endDate: "2027-01-06" },
      { _id: "missed", status: "scheduled", startDate: "2026-11-01", endDate: "2026-11-28" },
    ];
    const before = new Date("2026-12-10T00:30:00Z");
    const after = new Date("2026-12-10T04:00:00Z");
    expect(isFuturePlan(plans[1], before)).toBe(true);
    expect(isFuturePlan(plans[1], after)).toBe(false);
    expect(classifyTrainingPlanLifecycleCandidates(plans, trainingPlanDayBoundary(before))).toEqual({
      expired: [], missed: [plans[2]], duePlans: [],
    });
    expect(classifyTrainingPlanLifecycleCandidates(plans, trainingPlanDayBoundary(after))).toEqual({
      expired: [plans[0]], missed: [plans[2]], duePlans: [plans[1]],
    });
  });
  test("clasifica planes vencidos y prioriza la programacion mas reciente", () => {
    const today = new Date("2026-09-15T00:00:00.000Z");
    const result = classifyTrainingPlanLifecycleCandidates(
      [
        {
          _id: "expired",
          status: "active",
          endDate: "2026-09-14T00:00:00.000Z",
        },
        {
          _id: "future",
          status: "scheduled",
          startDate: "2026-09-20T00:00:00.000Z",
          endDate: "2026-10-20T00:00:00.000Z",
        },
        {
          _id: "due-old",
          status: "scheduled",
          startDate: "2026-09-10T00:00:00.000Z",
          endDate: "2026-10-10T00:00:00.000Z",
          updatedAt: "2026-09-10T10:00:00.000Z",
        },
        {
          _id: "due-new",
          status: "scheduled",
          startDate: "2026-09-12T00:00:00.000Z",
          endDate: "2026-10-12T00:00:00.000Z",
          updatedAt: "2026-09-14T10:00:00.000Z",
        },
      ],
      today,
    );

    expect(result.expired.map((plan) => plan._id)).toEqual(["expired"]);
    expect(result.duePlans.map((plan) => plan._id)).toEqual([
      "due-new",
      "due-old",
    ]);
  });
});
