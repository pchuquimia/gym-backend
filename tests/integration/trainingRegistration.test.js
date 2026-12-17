import { jest } from "@jest/globals";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import app from "../../src/app.js";
import MetricRefreshJob from "../../src/models/MetricRefreshJob.js";
import Routine from "../../src/models/Routine.js";
import Training from "../../src/models/Training.js";
import TrainingDraft from "../../src/models/TrainingDraft.js";
import TrainingPlan from "../../src/models/TrainingPlan.js";
import User from "../../src/models/User.js";

const date = "2026-10-29";
const sessionId = "training-registration-test";
const originalSecret = process.env.JWT_SECRET;
let database;

beforeAll(async () => {
  process.env.JWT_SECRET = crypto.randomBytes(48).toString("hex");
  database = await MongoMemoryReplSet.create({
    replSet: { count: 1, ip: "127.0.0.1" },
  });
  await mongoose.connect(database.getUri("rirfit_training_registration_test"));
  await Promise.all(
    Object.values(mongoose.models).map((model) => model.init()),
  );
});

afterAll(async () => {
  await mongoose.disconnect();
  await database?.stop();
  if (originalSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = originalSecret;
});

const setup = async () => {
  const user = await User.create({
    name: "Atleta de pruebas",
    email: `${crypto.randomUUID()}@example.invalid`,
    password: crypto.randomBytes(32).toString("hex"),
    activeSessions: [{ sessionId }],
  });
  const routine = await Routine.create({
    _id: crypto.randomUUID(),
    name: "Lower A",
    ownerId: user.id,
  });
  const token = jwt.sign(
    { id: user.id, sid: sessionId },
    process.env.JWT_SECRET,
    { expiresIn: "5m" },
  );
  const api = (method, path, body) =>
    request(app)
      [method](`/api/${path}`)
      .set("Authorization", `Bearer ${token}`)
      .send(body);
  const payload = {
    _id: crypto.randomUUID(),
    date,
    routineId: routine.id,
    routineName: routine.name,
    exercises: [
      {
        exerciseId: "sentadilla",
        exerciseName: "Sentadilla con barra",
        weightBasis: "total",
        sets: [
          { entries: [{ weightKg: 60, reps: 8, done: true }] },
          { entries: [{ weightKg: 65, reps: null, done: false }] },
        ],
      },
    ],
    timeEvents: [
      { type: "session_start", at: `${date}T15:00:00.000Z` },
      { type: "session_end", at: `${date}T15:20:00.000Z` },
    ],
  };
  const saveDraft = (trainingRequestId, lastUpdate, expectedUpdatedAt) =>
    api("put", "training-drafts/active", {
      snapshot: {
        selectedRoutineId: routine.id,
        trainingRequestId,
        lastUpdate,
      },
      expectedUpdatedAt,
    });
  return { api, user, routine, payload, saveDraft };
};

test("el coach registra la sesión en el historial del alumno vinculado", async () => {
  const { user, api, payload } = await setup();
  const coach = await User.create({
    name: "Coach de pruebas", role: "Entrenador",
    email: `${crypto.randomUUID()}@example.invalid`,
    password: crypto.randomBytes(32).toString("hex"), activeSessions: [{ sessionId }],
  });
  await User.findByIdAndUpdate(user.id, { assignedTrainerId: coach.id, trainingMode: "coach_managed" });
  const token = jwt.sign({ id: coach.id, sid: sessionId }, process.env.JWT_SECRET, { expiresIn: "5m" });
  await request(app).post("/api/trainings").set("Authorization", `Bearer ${token}`)
    .send({ ...payload, ownerId: user.id }).expect(201);
  const { body } = await api("get", `trainings/${payload._id}`).expect(200);
  expect(body).toMatchObject({ ownerId: user.id, sessionType: "supervised", supervisedBy: coach.id });
  expect(body.exercises[0].sets[0].entries[0]).toMatchObject({ weightKg: 60, reps: 8 });
  expect(await Training.countDocuments({ ownerId: coach.id })).toBe(0);
});

test("el detalle guardado reparte un minuto en diez segundos de trabajo y cincuenta de descanso", async () => {
  const { api, payload } = await setup();
  const at = (seconds) => new Date(Date.parse(payload.timeEvents[0].at) + seconds * 1000).toISOString();
  const exerciseId = payload.exercises[0].exerciseId;
  const timeEvents = [
    { type: "session_start", at: at(0) },
    { type: "exercise_selected", exerciseId, at: at(0) },
    { type: "set_complete", exerciseId, setId: "s1", source: "estimated", workSeconds: 40, at: at(10) },
    { type: "rest_start", exerciseId, at: at(10) },
    { type: "rest_end", at: at(60) },
    { type: "session_end", at: at(60) },
  ];
  await api("post", "trainings", { ...payload, timeEvents }).expect(201);
  const { body } = await api("get", `trainings/${payload._id}`).expect(200);
  const totals = { durationSeconds: 60, workSeconds: 10, restSeconds: 50, preparationSeconds: 0 };
  expect(body).toMatchObject({ ...totals, exerciseDurations: [{ exerciseId, ...totals }] });
});

test("persiste únicamente los valores válidos y aplica el mismo cálculo en el detalle y la analítica", async () => {
  const { api, payload } = await setup();
  const training = {
    ...payload,
    plannedSetCount: 3,
    exercises: [
      {
        ...payload.exercises[0],
        loadType: "external",
        weightBasis: "per_side",
        barWeightKg: 20,
        supportsUnilateral: true,
        movementMode: "unilateral",
        plannedSetCount: 3,
        sets: [
          { order: 1, entries: [{ weightKg: null, reps: 8, done: true }] },
          {
            order: 2,
            seriesType: "biserie",
            entries: [
              { weightKg: 10, reps: 8, done: true },
              { weightKg: 5, done: false },
            ],
          },
        ],
      },
    ],
  };
  await api("post", "trainings", training).expect(422);
  expect(await Training.exists({ _id: payload._id })).toBeNull();
  training.exercises[0].sets[0].entries[0].weightKg = 0;
  const { body: saved } = await api("post", "trainings", training).expect(201);
  expect(saved).toMatchObject({
    totalVolume: 160,
    volumeBreakdown: { recordedSets: 2, completedSets: 1, incompleteSets: 1 },
  });
  expect(saved.exercises[0].sets[1].entries[1]).toMatchObject({
    weightKg: 5,
    reps: null,
    done: false,
  });
  const { body: detail } = await api("get", `trainings/${payload._id}`).expect(
    200,
  );
  expect(detail.totalVolume).toBe(160);
  expect(detail.plannedSetCount).toBe(3);
  expect(detail.exercises[0]).toMatchObject({ plannedSetCount: 3, supportsUnilateral: true, movementMode: "unilateral" });
  const { body: analytics } = await api(
    "get",
    "trainings/exercise-history?exerciseId=sentadilla",
  ).expect(200);
  expect(analytics.items[0].exercises[0]).toMatchObject({
    loadType: "external",
    seriesType: "serie",
    plannedSetCount: 3,
    sets: [{ order: 1 }, { order: 2, seriesType: "biserie" }],
  });
});

test("el historial conserva los números de las series y el total planificado de una sesión parcial", async () => {
  const { api, payload } = await setup();
  const training = {
    ...payload,
    plannedSetCount: 4,
    exercises: [{
      ...payload.exercises[0],
      plannedSetCount: 4,
      sets: [
        { order: 1, weightKg: 60, reps: 10, done: true },
        { order: 3, weightKg: 80, reps: 6, done: true },
      ],
    }],
  };
  await api("post", "trainings", training).expect(201);
  const { body } = await api(
    "get",
    "trainings/exercise-history?exerciseId=sentadilla",
  ).expect(200);
  const saved = body.items.find((item) => item._id === payload._id);
  expect(saved.exercises[0]).toMatchObject({
    plannedSetCount: 4,
    sets: [
      { order: 1, weightKg: 60, reps: 10 },
      { order: 3, weightKg: 80, reps: 6 },
    ],
  });
});

test.each(["sequential_cycle", "flexible_guided"])(
  "guarda una sesión parcial sin avanzar el ciclo %s",
  async (scheduleMode) => {
    const { api, user, routine, payload } = await setup();
    const plan = await TrainingPlan.create({
      athleteId: user.id,
      name: "Plan de entrenamiento",
      startDate: new Date(date),
      endDate: new Date("2026-12-24"),
      scheduleMode,
      frequencyTarget: 2,
      weeklySchedule: [
        { slotId: "lower", order: 1, dayIndex: 1, routineId: routine.id },
        { slotId: "rest", order: 2, dayIndex: 2, type: "rest" },
      ],
    });
    const response = await api("post", "trainings", {
      ...payload,
      trainingPlanId: plan.id,
      trainingPlanSlotId: "lower",
      exercises: [
        {
          ...payload.exercises[0],
          sets: [{ entries: [{ weightKg: 65, reps: null, done: false }] }],
        },
      ],
    }).expect(201);
    expect(response.body.registrationWarnings).toEqual([
      expect.objectContaining({ code: "PLAN_CYCLE_UNCHANGED" }),
    ]);
    expect((await TrainingPlan.findById(plan.id)).cycleProgress).toMatchObject({
      currentIndex: 0,
      lastTrainingId: null,
    });
  },
);

test("concurrentes y reintentos devuelven la misma sesión aunque cambie el plan", async () => {
  const { api, user, routine, payload, saveDraft } = await setup();
  const plan = await TrainingPlan.create({
    athleteId: user.id,
    name: "Plan secuencial",
    startDate: new Date(date),
    endDate: new Date("2026-12-24"),
    scheduleMode: "sequential_cycle",
    frequencyTarget: 2,
    weeklySchedule: [
      { slotId: "lower", order: 1, dayIndex: 1, routineId: routine.id },
      { slotId: "rest", order: 2, dayIndex: 2, type: "rest" },
    ],
  });
  const training = {
    ...payload,
    trainingPlanId: plan.id,
    trainingPlanSlotId: "lower",
  };
  await saveDraft(training._id).expect(200);
  const saves = await Promise.all([
    api("post", "trainings", training),
    api("post", "trainings", training),
  ]);
  expect(saves.map(({ status }) => status).sort()).toEqual([200, 201]);
  expect(saves.every(({ body }) => body._id === training._id)).toBe(true);
  expect(await Training.countDocuments({ ownerId: user.id })).toBe(1);
  expect((await TrainingPlan.findById(plan.id)).cycleProgress).toMatchObject({
    currentIndex: 1,
    completedCycles: 0,
    lastTrainingId: training._id,
  });
  await TrainingPlan.findByIdAndUpdate(plan.id, { status: "completed" });
  await Routine.findByIdAndUpdate(routine.id, { isArchived: true });
  const replay = await api("post", "trainings", training)
    .expect(200)
    .expect("Idempotent-Replay", "true");
  expect(replay.body).toMatchObject({
    _id: training._id,
    durationSeconds: 1200,
    totalVolume: 480,
  });
  const history = await api("get", `trainings/${training._id}`).expect(200);
  expect(history.body.exercises[0].sets[1].entries[0]).toMatchObject({
    weightKg: 65,
    done: false,
  });
  expect(await TrainingDraft.exists({ ownerId: user.id })).toBeNull();
});

test("dos ediciones del historial usan la misma versión y solo una puede guardarse", async () => {
  const { api, payload } = await setup();
  const { body: saved } = await api("post", "trainings", payload).expect(201);
  const edit = (weightKg) => ({
    ...payload,
    edit: {
      requestId: crypto.randomUUID(),
      expectedUpdatedAt: saved.updatedAt,
    },
    timeEvents: [],
    durationSeconds: 0,
    exercises: [
      {
        ...payload.exercises[0],
        sets: [{ entries: [{ weightKg, reps: 8, done: true }] }],
      },
    ],
  });
  const edits = [edit(60), edit(65)];
  const results = await Promise.all(
    edits.map((body) => api("put", `trainings/${saved._id}`, body)),
  );
  expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
  const winningIndex = results.findIndex(({ status }) => status === 200);
  expect(results[1 - winningIndex].body.code).toBe("TRAINING_EDIT_CHANGED");
  const replay = await api("put", `trainings/${saved._id}`, edits[winningIndex])
    .expect(200)
    .expect("Idempotent-Replay", "true");
  expect(replay.body).toMatchObject({
    durationSeconds: 1200,
    totalVolume: results[winningIndex].body.totalVolume,
  });
  expect(replay.body.timeEvents).toEqual(saved.timeEvents);
});

test("un dispositivo con una versión antigua no puede reemplazar ni eliminar el borrador de otro", async () => {
  const { api, saveDraft } = await setup();
  const initial = await saveDraft("same-draft", 1000, null).expect(200);
  const version = initial.body.draft.updatedAt;
  const latest = await saveDraft("same-draft", 2000, version).expect(200);
  expect(latest.body.draft.updatedAt).not.toBe(version);
  expect(
    (await saveDraft("same-draft", 3000, version).expect(409)).body.code,
  ).toBe("STALE_TRAINING_DRAFT");
  await api(
    "delete",
    `training-drafts/active?trainingRequestId=same-draft&expectedUpdatedAt=${encodeURIComponent(version)}`,
  ).expect(204);
  expect(
    (await api("get", "training-drafts/active").expect(200)).body.draft.snapshot
      .lastUpdate,
  ).toBe(2000);
});

test("exige una versión vigente para reemplazar un registro anterior y acepta el reintento", async () => {
  const { api, user, payload, saveDraft } = await setup();
  const old = await Training.create({ ...payload, ownerId: user.id });
  const replacement = { ...payload, _id: crypto.randomUUID() };
  const duplicate = await api("post", "trainings", replacement).expect(409);
  expect(duplicate.body).toMatchObject({
    code: "DUPLICATE_TRAINING",
    details: {
      existingTrainingId: old.id,
      updatedAt: old.updatedAt.toISOString(),
      canReplace: true,
    },
  });
  const update = {
    ...replacement,
    exercises: [
      {
        ...replacement.exercises[0],
        sets: [{ entries: [{ weightKg: 70, reps: 10, done: true }] }],
      },
    ],
    replacement: {
      requestId: replacement._id,
      expectedUpdatedAt: duplicate.body.details.updatedAt,
    },
  };
  const editedAt = new Date(old.updatedAt.getTime() + 1000);
  await Training.findByIdAndUpdate(
    old.id,
    { $set: { updatedAt: editedAt } },
    { timestamps: false },
  );
  const conflict = await api("put", `trainings/${old.id}`, update).expect(409);
  expect(conflict.body.code).toBe("TRAINING_REPLACEMENT_CHANGED");
  expect((await Training.findById(old.id)).exercises[0].sets).toHaveLength(2);
  update.replacement.expectedUpdatedAt = editedAt.toISOString();
  await saveDraft(replacement._id).expect(200);
  const saved = await api("put", `trainings/${old.id}`, update).expect(200);
  const replay = await api("put", `trainings/${old.id}`, update)
    .expect(200)
    .expect("Idempotent-Replay", "true");
  expect(replay.body).toMatchObject({
    _id: old.id,
    totalVolume: 700,
    updatedAt: saved.body.updatedAt,
  });
  expect(await Training.countDocuments({ ownerId: user.id })).toBe(1);
  expect(await TrainingDraft.exists({ ownerId: user.id })).toBeNull();
});

test("desvincula un borrador finalizado y conserva un borrador más reciente durante la limpieza", async () => {
  const { api, user, payload, saveDraft } = await setup();
  await api("post", "trainings", payload).expect(201);
  await saveDraft(payload._id).expect(409);
  expect((await api("get", "training-drafts/active").expect(200)).body).toEqual(
    { draft: null },
  );
  await saveDraft("new-training", 2000).expect(200);
  const stale = await saveDraft(payload._id, 1000).expect(409);
  expect(stale.body.code).toBe("TRAINING_ALREADY_COMPLETED");
  await api(
    "delete",
    `training-drafts/active?trainingRequestId=${payload._id}`,
  ).expect(204);
  expect(
    await TrainingDraft.exists({
      ownerId: user.id,
      trainingRequestId: "new-training",
    }),
  ).toBeTruthy();
});

test("confirma el guardado aunque la cola de métricas falle después de escribir la sesión", async () => {
  const { api, user, payload } = await setup();
  jest
    .spyOn(MetricRefreshJob, "findByIdAndUpdate")
    .mockRejectedValueOnce(new Error("Cola de prueba no disponible"));
  jest.spyOn(console, "warn").mockImplementation(() => {});
  await api("post", "trainings", payload).expect(201);
  expect(
    await Training.exists({ _id: payload._id, ownerId: user.id }),
  ).toBeTruthy();
});

test("descarta copias con otra clave e igual inicio sin perder una nueva sesion", async () => {
  const { api, payload } = await setup();
  const snapshot = {
    trainingRequestId: "other-device",
    replacementTraining: { id: payload._id },
    selectedRoutineId: payload.routineId,
    sessionDate: payload.date,
    timeEvents: [payload.timeEvents[0]],
  };
  const query = new URLSearchParams({
    localRequestId: "local-copy",
    routineId: payload.routineId,
    sessionDate: payload.date,
    startedAt: payload.timeEvents[0].at,
  });
  await api("put", "training-drafts/active", { snapshot }).expect(200);
  await api("post", "trainings", payload).expect(201);
  const late = await api("put", "training-drafts/active", { snapshot }).expect(409);
  expect(late.body.code).toBe("TRAINING_ALREADY_COMPLETED");
  const read = () => api("get", "training-drafts/active?" + query).expect(200);
  expect((await read()).body).toEqual({ draft: null, completedRequestId: "local-copy" });
  expect((await api("get", "training-drafts/active")).body.draft).toBeNull();
  const next = { type: "session_start", at: payload.date + "T17:00:00.000Z" };
  query.set("startedAt", next.at);
  await api("put", "training-drafts/active", { snapshot: { ...snapshot, timeEvents: [next] } }).expect(200);
  const result = (await read()).body;
  expect(result.completedRequestId).toBeUndefined();
  expect(result.draft.trainingRequestId).toBe(snapshot.trainingRequestId);
});
