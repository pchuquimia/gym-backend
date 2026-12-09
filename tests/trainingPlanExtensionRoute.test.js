import { jest } from "@jest/globals";
import express from "express";
import request from "supertest";
import TrainingPlan from "../src/models/TrainingPlan.js";
import { calculatePlanExtension } from "../src/utils/trainingPlanExtension.js";

const source = {
  _id: "plan-original",
  athleteId: "athlete",
  name: "Mes 1",
  status: "completed",
  startDate: new Date("2026-08-10"),
  endDate: new Date("2026-10-25"),
  updatedAt: new Date("2026-10-20T10:00:00Z"),
  durationWeeks: 11,
};

const extendTrainingPlanInPlace = jest.fn(async ({ additionalWeeks }) => ({
  ...source,
  ...calculatePlanExtension(source, additionalWeeks, new Date("2026-10-25")),
}));
const syncTrainingPlanLifecycle = jest.fn().mockResolvedValue(false);

jest.unstable_mockModule("../src/middleware/authMiddleware.js", () => ({
  protect: (req, _res, next) => {
    req.user = { id: "athlete", role: "Cliente", trainingMode: "self_managed" };
    next();
  },
  ensureCanAccessOwner: jest.fn(),
}));
jest.unstable_mockModule("../src/utils/trainingPlanLifecycle.js", () => ({
  syncTrainingPlanLifecycle,
  isFuturePlan: jest.fn(),
}));
jest.unstable_mockModule("../src/services/trainingPlanExtensionService.js", () => ({
  extendTrainingPlanInPlace,
}));

const { default: plansRouter } = await import("../src/routes/plans.js");
const app = express();
app.use(express.json());
app.use("/api/plans", plansRouter);
app.use((error, _req, res, _next) => {
  res.status(error.status || 500).json({ error: error.message });
});

test("la creación rápida devuelve el mismo plan al reintentar con el mismo identificador", async () => {
  const documents = new Map();
  const findOne = jest.spyOn(TrainingPlan, "findOne").mockImplementation(async (filter) =>
    documents.get(filter._id) || null,
  );
  const create = jest.spyOn(TrainingPlan, "create").mockImplementation(async (plan) => {
    documents.set(plan._id, plan);
    return plan;
  });
  try {
    const payload = {
      name: "Plan rápido",
      startDate: "2099-01-01",
      durationWeeks: 5,
      requestId: "a".repeat(32),
      weeklySchedule: Array.from({ length: 7 }, (_, index) => ({
        dayIndex: index + 1,
        type: index === 0 ? "training" : "rest",
      })),
    };
    const first = await request(app).post("/api/plans").send(payload);
    const retry = await request(app).post("/api/plans").send(payload);
    expect(first.status).toBe(201);
    expect(retry.status).toBe(200);
    expect(retry.body._id).toBe(first.body._id);
    expect(create).toHaveBeenCalledTimes(1);
    const invalid = await request(app).post("/api/plans").send({
      ...payload, requestId: "b".repeat(32), notes: "x".repeat(1001),
    });
    expect(invalid.status).toBe(400);
  } finally {
    findOne.mockRestore();
    create.mockRestore();
  }
});

test("un atleta puede consultar un plan de su antiguo coach, pero no activarlo", async () => {
  const findOne = jest.spyOn(TrainingPlan, "findOne").mockResolvedValue({
    ...source,
    status: "paused",
    coachId: "former-coach",
  });
  try {
    const response = await request(app)
      .patch("/api/plans/plan-original/status")
      .send({ status: "active" });

    expect(findOne).toHaveBeenCalledWith({
      _id: source._id,
      athleteId: source.athleteId,
    });
    expect(response.status).toBe(403);
    expect(response.body.error).toMatch(/planificación personal/);
  } finally {
    findOne.mockRestore();
  }
});

describe("contrato HTTP de extensión de planificación", () => {
  beforeEach(() => jest.clearAllMocks());

  test("acepta dos semanas adicionales sin pedir una nueva fecha de inicio", async () => {
    const response = await request(app)
      .post("/api/plans/plan-original/extend")
      .send({
        additionalWeeks: 2,
        expectedEndDate: source.endDate,
        expectedUpdatedAt: source.updatedAt,
      });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      _id: source._id,
      name: source.name,
      startDate: source.startDate.toISOString(),
      endDate: "2026-11-08T00:00:00.000Z",
      durationWeeks: 13,
      status: "active",
    });
    expect(extendTrainingPlanInPlace).toHaveBeenCalledTimes(1);
    expect(extendTrainingPlanInPlace).toHaveBeenCalledWith({
      planId: source._id,
      athleteId: source.athleteId,
      additionalWeeks: 2,
      expectedEndDate: source.endDate.toISOString(),
      expectedUpdatedAt: source.updatedAt.toISOString(),
    });
  });

  test("mantiene el alias durationWeeks para clientes anteriores", async () => {
    const response = await request(app)
      .post("/api/plans/plan-original/extend")
      .send({ durationWeeks: 2 });
    expect(response.status).toBe(200);
    expect(response.body.durationWeeks).toBe(13);
  });

  test("prioriza las semanas adicionales sobre el alias antiguo", async () => {
    const response = await request(app)
      .post("/api/plans/plan-original/extend")
      .send({ additionalWeeks: 2, durationWeeks: 8 });
    expect(response.status).toBe(200);
    expect(response.body.endDate).toBe("2026-11-08T00:00:00.000Z");
  });

  test.each([0, 53, 1.5])("rechaza una extensión inválida de %s semanas", async (weeks) => {
    const response = await request(app)
      .post("/api/plans/plan-original/extend")
      .send({ additionalWeeks: weeks, durationWeeks: 2 });
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/1 a 52/);
  });
});
