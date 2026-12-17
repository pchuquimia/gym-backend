import crypto from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import jwt from "jsonwebtoken";
import request from "supertest";
import app from "../../src/app.js";
import User from "../../src/models/User.js";
import TrainingPlan from "../../src/models/TrainingPlan.js";
import Training from "../../src/models/Training.js";
import Routine from "../../src/models/Routine.js";
import CoachWorkflowSettings from "../../src/models/CoachWorkflowSettings.js";
import WeightEntry from "../../src/models/WeightEntry.js";
import Photo from "../../src/models/Photo.js";
import { normalizeFollowUp } from "../../src/utils/coachWorkflow.js";
import { trainingPlanDayBoundary } from "../../src/utils/trainingPlanDate.js";
import { resetAuthenticationUserCache } from "../../src/services/authenticationUserCache.js";

let database;
let coach;
let athlete;
let plan;
const previousSecret = process.env.JWT_SECRET;
const today = "2026-10-29";
const policy = (overrides = {}) =>
  normalizeFollowUp({
    checkIn: { enabled: false },
    weight: { enabled: false },
    photos: { enabled: false },
    measurements: { enabled: false },
    finalEvaluation: { enabled: false },
    ...overrides,
  });
const token = (user) =>
  `Bearer ${jwt.sign({ id: user.id, sid: "follow-up-test" }, process.env.JWT_SECRET, { expiresIn: "5m" })}`;
const dashboard = (date = today) =>
  request(app)
    .get(`/api/dashboard/bootstrap/core?today=${date}`)
    .set("Authorization", token(athlete));
const saveWorkflow = (followUp) =>
  request(app)
    .put("/api/coach/workflow-settings")
    .set("Authorization", token(coach))
    .send({
      intakeQuestions: [
        {
          key: "goal",
          label: "Tu objetivo",
          type: "short_text",
          enabled: true,
          required: true,
        },
      ],
      followUp,
    });

beforeAll(async () => {
  process.env.JWT_SECRET = crypto.randomBytes(48).toString("hex");
  database = await MongoMemoryReplSet.create({
    replSet: { count: 1, ip: "127.0.0.1" },
  });
  await mongoose.connect(database.getUri("rirfit_follow_up_test"));
  await Promise.all(
    Object.values(mongoose.models).map((Model) => Model.init()),
  );
});
afterAll(async () => {
  await mongoose.disconnect();
  await database?.stop();
  if (previousSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = previousSecret;
});
beforeEach(async () => {
  resetAuthenticationUserCache();
  for (const Model of Object.values(mongoose.models))
    await Model.deleteMany({});
  const account = (extra) =>
    User.create({
      name: "Atleta de prueba",
      email: `${crypto.randomUUID()}@example.invalid`,
      password: crypto.randomBytes(32).toString("hex"),
      activeSessions: [{ sessionId: "follow-up-test" }],
      ...extra,
    });
  coach = await account({ role: "Entrenador" });
  athlete = await account({
    assignedTrainerId: coach.id,
    trainingMode: "coach_managed",
  });
  plan = await TrainingPlan.create({
    name: "Bloque de fuerza",
    athleteId: athlete.id,
    coachId: coach.id,
    startDate: "2026-10-01",
    endDate: "2027-12-31",
    durationWeeks: 65,
    frequencyTarget: 3,
    scheduleMode: "fixed",
    status: "active",
    weeklySchedule: [
      {
        slotId: "lower-a",
        order: 1,
        dayIndex: 4,
        type: "training",
        routineId: "lower-a",
      },
    ],
    followUp: { ...policy(), useCoachDefaults: true },
  });
});

test("datos, check-in y cartera funcionan sin suscripción y respetan los permisos", async () => {
  const independent = await User.create({
    name: "Atleta independiente",
    email: `${crypto.randomUUID()}@example.invalid`,
    password: crypto.randomBytes(32).toString("hex"),
    activeSessions: [{ sessionId: "follow-up-test" }],
  });
  const as = (user, path) =>
    request(app).get(path).set("Authorization", token(user));
  for (const user of [athlete, independent]) {
    const analytics = await as(user, `/api/analytics/intelligence?today=${today}`).expect(200);
    expect(analytics.body.advanced).toMatchObject({ available: true, requiresPremium: false });
    await as(user, "/api/check-ins/latest").expect(200);
  }
  const dashboard = await as(independent, `/api/dashboard/bootstrap/analytics?today=${today}`).expect(200);
  expect(dashboard.body.intelligence.advanced.available).toBe(true);
  await as(coach, "/api/coach/portfolio").expect(200);
  await as(independent, "/api/coach/portfolio").expect(403);
  await as(independent, "/api/billing/me").expect(404);
});

test("el dashboard respeta las tareas del coach y actualiza la respuesta en caché al editarlas", async () => {
  await saveWorkflow(
    policy({
      checkIn: { enabled: true, cadence: "daily" },
      weight: {
        enabled: true,
        frequencyUnit: "day",
        frequencyInterval: 1,
        required: true,
      },
      photos: {
        enabled: true,
        frequencyUnit: "day",
        frequencyInterval: 7,
        views: ["front"],
        required: false,
      },
    }),
  ).expect(200);
  const first = await dashboard().expect(200);
  expect(first.body.followUp.missions.map((mission) => mission.type)).toEqual([
    "check_in",
    "weight",
    "photos",
  ]);
  expect(first.body.followUp.missions[2]).toMatchObject({
    required: false,
    views: ["front"],
  });
  expect((await dashboard().expect(200)).headers["x-data-cache"]).toBe(
    "BOOTSTRAP-CORE-HIT",
  );
  await saveWorkflow(
    policy({
      measurements: {
        enabled: true,
        frequencyUnit: "day",
        frequencyInterval: 1,
        fields: ["waist", "arm"],
        required: true,
      },
    }),
  ).expect(200);
  const changed = await dashboard().expect(200);
  expect(changed.headers["x-data-cache"]).toBe("BOOTSTRAP-CORE-MISS");
  expect(changed.body.followUp.missions).toEqual([
    expect.objectContaining({
      type: "measurements",
      fields: ["waist", "arm"],
      required: true,
    }),
  ]);
  await request(app)
    .post("/api/measurements")
    .set("Authorization", token(athlete))
    .send({ dateKey: today, values: { waist: 80 } })
    .expect(201);
  expect(
    (await dashboard().expect(200)).body.followUp.missions[0],
  ).toMatchObject({ completed: false, subtitle: "1 medida pendiente" });
  await request(app)
    .post("/api/measurements")
    .set("Authorization", token(athlete))
    .send({ dateKey: today, values: { waist: 80, arm: 32 } })
    .expect(201);
  expect(
    (await dashboard().expect(200)).body.followUp.missions[0],
  ).toMatchObject({ completed: true, subtitle: "Registradas hoy" });
});

test("una foto privada del entrenamiento completa el registro del atleta sin compartirla", async () => {
  await saveWorkflow(
    policy({
      photos: {
        enabled: true,
        frequencyUnit: "day",
        frequencyInterval: 1,
        views: ["front", "side", "back"],
        required: true,
      },
    }),
  ).expect(200);
  const training = await Training.create({ ownerId: athlete.id, date: today });
  const privatePhoto = { ownerId: athlete.id, date: today, type: "gym", view: "front", visibility: "private" };
  await Photo.insertMany([
    privatePhoto,
    { ...privatePhoto, date: "2026-10-28", sessionId: training.id },
    { ...privatePhoto, type: "profile", sessionId: training.id },
  ]);
  expect((await dashboard().expect(200)).body.followUp.missions[0]).toMatchObject({
    type: "photos", completed: false, subtitle: "3 vistas pendientes",
  });

  const image = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aW9sAAAAASUVORK5CYII=",
    "base64",
  );
  const uploaded = await request(app)
    .post("/api/photos/upload")
    .set("Authorization", token(athlete))
    .field("date", today)
    .field("type", "gym")
    .field("view", "front")
    .field("visibility", "private")
    .field("sessionId", training.id)
    .attach("file", image, { filename: "workout.png", contentType: "image/png" })
    .expect(201);

  expect(uploaded.body).toMatchObject({ visibility: "private", sessionId: training.id });
  expect((await dashboard().expect(200)).body.followUp.missions[0]).toMatchObject({
    type: "photos", completed: true, subtitle: "Registro completado",
  });
  await request(app)
    .get(uploaded.body.contentUrl)
    .set("Authorization", token(coach))
    .expect(403);
  await request(app)
    .delete(`/api/photos/${uploaded.body._id}`)
    .set("Authorization", token(athlete))
    .expect(200);
  expect((await dashboard().expect(200)).body.followUp.missions[0]).toMatchObject({ completed: false });
});

test("mantiene visibles los registros asignados entre fechas y oculta los desactivados", async () => {
  await saveWorkflow(
    policy({
      photos: {
        enabled: true,
        frequencyUnit: "day",
        frequencyInterval: 7,
        views: ["front"],
      },
    }),
  ).expect(200);
  expect(
    (await dashboard("2026-10-30").expect(200)).body.followUp.missions,
  ).toEqual([
    expect.objectContaining({
      type: "photos",
      dueToday: false,
      nextDueDate: "2026-11-05",
    }),
  ]);
  expect(
    (await dashboard(today).expect(200)).body.followUp.missions.map(
      (mission) => mission.type,
    ),
  ).toEqual(["photos"]);
  expect(
    (await dashboard(today).expect(200)).body.followUp.missions[0],
  ).toMatchObject({ dueToday: true, nextDueDate: today });
  await saveWorkflow(policy()).expect(200);
  expect((await dashboard().expect(200)).body.followUp.missions).toEqual([]);
});

test("la configuración personalizada del alumno prevalece sobre la general del coach", async () => {
  await TrainingPlan.updateOne(
    { _id: plan._id },
    {
      $set: {
        followUp: {
          ...policy({
            measurements: {
              enabled: true,
              frequencyUnit: "day",
              frequencyInterval: 1,
              fields: ["arm"],
            },
          }),
          useCoachDefaults: false,
        },
      },
    },
  );
  await saveWorkflow(
    policy({
      weight: { enabled: true, frequencyUnit: "day", frequencyInterval: 1 },
    }),
  ).expect(200);
  const result = await dashboard().expect(200);
  expect(result.body.followUp.missions).toEqual([
    expect.objectContaining({ type: "measurements", fields: ["arm"] }),
  ]);
  expect(
    await CoachWorkflowSettings.countDocuments({ coachId: coach.id }),
  ).toBe(1);
});

test("el check-in asignado se puede completar sin suscripción y se refleja en seguimiento", async () => {
  await saveWorkflow(
    policy({ checkIn: { enabled: true, cadence: "daily" } }),
  ).expect(200);
  expect(
    (await dashboard().expect(200)).body.followUp.missions[0],
  ).toMatchObject({ type: "check_in", completed: false });
  await request(app)
    .post("/api/check-ins")
    .set("Authorization", token(athlete))
    .send({
      dateKey: today,
      sleep: 4,
      energy: 4,
      stress: 2,
      soreness: 2,
      motivation: 4,
      jointPain: 1,
    })
    .expect(201);
  expect(
    (await dashboard().expect(200)).body.followUp.missions[0],
  ).toMatchObject({ type: "check_in", completed: true });
});

test("el atleta activa y desactiva el agua como preferencia propia sin asignarse una tarea del coach", async () => {
  await saveWorkflow(policy()).expect(200);
  const initial = await dashboard().expect(200);
  expect(initial.body.profile.profile.hydrationTrackingEnabled).toBe(false);
  for (const enabled of [true, false]) {
    const saved = await request(app)
      .patch("/api/auth/profile")
      .set("Authorization", token(athlete))
      .send({ hydrationTrackingEnabled: enabled })
      .expect(200);
    expect(saved.body.profile.hydrationTrackingEnabled).toBe(enabled);
    const fresh = await dashboard().expect(200);
    expect(fresh.body.profile.profile.hydrationTrackingEnabled).toBe(enabled);
    expect(fresh.body.followUp.missions).toEqual([]);
    expect(
      (await User.findById(athlete.id)).profile.hydrationTrackingEnabled,
    ).toBe(enabled);
  }
  await request(app)
    .patch("/api/auth/profile")
    .set("Authorization", token(athlete))
    .send({ hydrationTrackingEnabled: "invalid" })
    .expect(400);
});

test("las tarjetas del coach reciben el total real aunque la ficha limite el historial reciente", async () => {
  await WeightEntry.insertMany(
    Array.from({ length: 18 }, (_, index) => ({
      ownerId: athlete.id,
      recordedBy: athlete.id,
      dateKey: `2026-10-${String(index + 1).padStart(2, "0")}`,
      weightKg: 70 + index * 0.1,
    })),
  );
  await WeightEntry.create({
    ownerId: coach.id,
    recordedBy: coach.id,
    dateKey: today,
    weightKg: 80,
  });
  await Photo.insertMany([
    {
      ownerId: athlete.id,
      date: today,
      visibility: "coach",
      type: "home",
      view: "front",
    },
    {
      ownerId: athlete.id,
      date: today,
      visibility: "private",
      type: "home",
      view: "front",
    },
    {
      ownerId: athlete.id,
      date: today,
      visibility: "coach",
      type: "profile",
      view: "front",
    },
  ]);
  const result = await request(app)
    .get(`/api/coach/athletes/${athlete.id}/overview`)
    .set("Authorization", token(coach))
    .expect(200);
  expect(result.body.followUpRecords.weights).toHaveLength(12);
  expect(result.body.followUpRecords.photos).toHaveLength(1);
  expect(result.body.followUpRecords.counts).toEqual({
    weights: 18,
    photos: 1,
    measurements: 0,
    assessments: 0,
    checkIns: 0,
  });
  expect(result.body.followUpRecords.weights[0].dateKey).toBe("2026-10-18");
});

test("el alumno independiente guarda frecuencias y el dashboard usa sus últimos registros", async () => {
  await User.findByIdAndUpdate(athlete.id, {
    $set: { assignedTrainerId: null, trainingMode: "independent" },
  });
  const schedule = { weight: 7, photos: 14, measurements: 0 };
  const saved = await request(app)
    .patch("/api/auth/profile")
    .set("Authorization", token(athlete))
    .send({ personalTrackingSchedule: schedule });
  expect(saved.status).toBe(200);
  expect(saved.body.profile.personalTrackingSchedule).toEqual(schedule);

  const first = await dashboard();
  expect(first.body.followUp.missions).toEqual([
    expect.objectContaining({ type: "weight", personal: true, dueToday: true, completed: false }),
    expect.objectContaining({ type: "photos", personal: true, dueToday: true, completed: false }),
  ]);

  await WeightEntry.create({ ownerId: athlete.id, recordedBy: athlete.id, dateKey: today, weightKg: 72 });
  const next = await dashboard("2026-10-30");
  expect(next.body.followUp.missions).toContainEqual(
    expect.objectContaining({ type: "weight", dueToday: false, nextDueDate: "2026-11-05" }),
  );

  const invalid = await request(app)
    .patch("/api/auth/profile")
    .set("Authorization", token(athlete))
    .send({ personalTrackingSchedule: { ...schedule, weight: 999 } });
  expect(invalid.status).toBe(400);
});

test("el administrador tiene seguimiento propio y conserva el del alumno al cambiar de cuenta", async () => {
  await User.findByIdAndUpdate(coach.id, { $set: { role: "Admin" } });
  const saved = await request(app)
    .patch("/api/auth/profile")
    .set("Authorization", token(coach))
    .send({ personalTrackingSchedule: { weight: 7, photos: 0, measurements: 0 } });
  expect(saved.status).toBe(200);
  const personal = await request(app)
    .get(`/api/dashboard/bootstrap/core?today=${today}`)
    .set("Authorization", token(coach));
  expect(personal.status).toBe(200);
  expect(personal.body.followUp.missions).toEqual([
    expect.objectContaining({ id: "personal-weight", personal: true, dueToday: true }),
  ]);

  const student = await request(app)
    .get(`/api/dashboard/bootstrap/core?today=${today}&athleteId=${athlete.id}`)
    .set("Authorization", token(coach));
  expect(student.status).toBe(200);
  expect(student.body.ownerId).toBe(athlete.id);
  expect(student.body.followUp.missions).not.toContainEqual(expect.objectContaining({ personal: true }));
});

test("rechaza una evaluación que solo tiene preguntas condicionales", async () => {
  const response = await request(app)
    .put("/api/coach/workflow-settings")
    .set("Authorization", token(coach))
    .send({
      intakeQuestions: [{
        key: "home_equipment",
        label: "¿Con qué puedes entrenar en casa?",
        type: "multiple_choice",
        options: ["Mancuernas", "Bandas"],
        enabled: true,
      }],
      followUp: policy(),
    });
  expect(response.status).toBe(400);
  expect(response.body.error).toMatch(/todos los alumnos/);
});

test("lista y revoca invitaciones sin volver a exponer el enlace original", async () => {
  const create = await request(app).post("/api/coach/invitations")
    .set("Authorization", token(coach)).expect(201);
  const inviteToken = new URL(create.body.invitationUrl).pathname.split("/").pop();
  const pending = await request(app).get("/api/coach/invitations")
    .set("Authorization", token(coach)).expect(200);
  expect(pending.body).toEqual([expect.objectContaining({
    id: create.body.id, expiresAt: create.body.expiresAt, status: "pending",
  })]);
  expect(pending.body[0].invitationUrl).toBeUndefined();
  await request(app).get(`/api/coach/invitations/${inviteToken}`).expect(200);
  await request(app).delete(`/api/coach/invitations/${create.body.id}`)
    .set("Authorization", token(coach)).expect(200);
  const unavailable = await request(app).get(`/api/coach/invitations/${inviteToken}`).expect(410);
  expect(unavailable.body).toMatchObject({
    code: "INVITATION_REVOKED",
    error: "Esta invitación fue cancelada",
  });
});

test("el alumno vinculado ve el plan programado y sus días sin exponer el borrador", async () => {
  const base = {
    athleteId: athlete.id,
    coachId: coach.id,
    startDate: "2099-12-07",
    durationWeeks: 4,
    scheduleMode: "fixed",
    weeklySchedule: [
      { slotId: "monday", dayIndex: 1, order: 1, type: "training", routineId: "assigned" },
    ],
  };
  const scheduled = await TrainingPlan.create({ ...base, name: "Próximo plan", status: "scheduled" });
  await Routine.create({
    _id: "assigned", name: "Piernas A", ownerId: athlete.id,
    trainingPlanId: scheduled.id, isArchived: true, isAvailableForTraining: false,
  });
  const draft = await TrainingPlan.create({ ...base, name: "Borrador", status: "draft" });
  const foreign = await TrainingPlan.create({ ...base, coachId: athlete.id, name: "Otro coach", status: "scheduled" });
  const result = await request(app).get("/api/plans").set("Authorization", token(athlete)).expect(200);
  const visibleIds = result.body.map((item) => item._id);
  expect(visibleIds).toContain(scheduled.id);
  expect(result.body.find((item) => item._id === scheduled.id).weeklySchedule[0]).toMatchObject({
    routineName: "Piernas A",
  });
  expect(visibleIds).not.toContain(draft.id);
  expect(visibleIds).not.toContain(foreign.id);
});

test("la ficha, el informe y la cartera separan actividad libre de adherencia", async () => {
  await Training.create({
    ownerId: athlete.id, date: "2026-10-28", routineName: "Rutina libre",
  });
  const path = `/api/coach/athletes/${athlete.id}`;
  const read = (endpoint) => request(app).get(`${endpoint}?today=${today}`)
    .set("Authorization", token(coach)).expect(200);
  const overview = await read(`${path}/overview`);
  const report = await read(`${path}/weekly-report`);
  const portfolio = await read("/api/coach/portfolio");
  const adherence = { completed: 0, target: 1, percentage: 0, available: true };
  expect(overview.body.weeklyActivity.sessions).toHaveLength(1);
  expect(overview.body.weeklyActivity.adherence).toEqual(adherence);
  expect(report.body).toMatchObject({ adherence, outsidePlan: 1 });
  expect(report.body.missedSessions).toEqual([{ date: today, focus: "Entrenamiento" }]);
  expect(portfolio.body.summary).toMatchObject({ sessionsThisWeek: 1, adherence: 0 });

  await Training.create({
    ownerId: athlete.id, date: today, routineName: "Piernas A",
    trainingPlanId: plan.id, trainingPlanSlotId: "lower-a",
  });
  const updated = await read(`${path}/weekly-report`);
  expect(updated.body.adherence).toMatchObject({ completed: 1, percentage: 100 });
  expect(updated.body.outsidePlan).toBe(1);
});

test("personaliza un día sin modificar la plantilla ni el otro día y conserva la copia al editar", async () => {
  const original = { exerciseId: "press", name: "Press", sets: 3 };
  await Routine.create({ _id: "src", ownerId: coach.id, name: "Torso", exercises: [original] });
  const path = `/api/coach/athletes/${athlete.id}/plans`;
  const payload = {
    name: "Semana individual", durationWeeks: 4, startDate: today, scheduleMode: "fixed",
    weeklySchedule: Array.from({ length: 7 }, (_, i) => ({
      dayIndex: i + 1, type: i < 2 ? "training" : "rest", sourceRoutineId: i < 2 ? "src" : null,
    })),
  };
  payload.weeklySchedule[0].customRoutine = { name: "Adaptada", exercises: [{ ...original, sets: 0 }] };
  await request(app).post(path).set("Authorization", token(coach)).send(payload).expect(400);
  payload.weeklySchedule[0].customRoutine.exercises[0].sets = 5;
  const { body } = await request(app).post(path).set("Authorization", token(coach)).send(payload).expect(201);
  const [first, second] = body.weeklySchedule;
  expect(first.routineId).not.toBe(second.routineId);
  const update = () => request(app).put(`${path}/${body._id}`).set("Authorization", token(coach))
    .send({ ...payload, weeklySchedule: body.weeklySchedule }).expect(200);
  await update();
  expect((await Routine.findById(first.routineId)).exercises[0].sets).toBe(5);
  first.customRoutine = { name: "Cambio", exercises: [{ ...original, sets: 4 }] };
  const changed = await update();
  expect(changed.body.weeklySchedule[0].routineId).toBe(first.routineId);
  expect((await Routine.findById(first.routineId)).exercises[0].sets).toBe(4);
  for (const id of [second.routineId, "src"]) expect((await Routine.findById(id)).exercises[0].sets).toBe(3);
});

test("editar la semana conserva la copia personalizada y la fecha de fin ampliada", async () => {
  await Routine.create({ _id: "source-legs", ownerId: coach.id, name: "Piernas" });
  await Routine.create({
    _id: "lower-a", ownerId: athlete.id, trainingPlanId: plan.id,
    sourceRoutineId: "source-legs", name: "Piernas individual",
  });
  await request(app).put(`/api/coach/athletes/${athlete.id}/plans/${plan.id}`)
    .set("Authorization", token(coach))
    .send({
      name: "Plan ajustado", durationWeeks: 65, startDate: "2026-10-01", scheduleMode: "fixed",
      weeklySchedule: Array.from({ length: 7 }, (_, index) => ({
        dayIndex: index + 1, type: index === 3 ? "training" : "rest",
        sourceRoutineId: index === 3 ? "source-legs" : undefined,
      })),
    })
    .expect(200);
  const updated = await TrainingPlan.findById(plan.id);
  expect(updated.endDate).toEqual(plan.endDate);
  expect(updated.weeklySchedule[3].routineId).toBe("lower-a");
  expect((await Routine.findById("lower-a")).name).toBe("Piernas individual");
});

test.each(["active", "scheduled"])("editar un plan publicado (%s) sin completar sus rutinas conserva el plan y sus rutinas", async (status) => {
  await TrainingPlan.updateOne({ _id: plan.id }, { $set: { status } });
  const routine = await Routine.create({
    _id: "lower-a", name: "Piernas A", ownerId: athlete.id, trainingPlanId: plan.id,
    isArchived: status !== "active", isAvailableForTraining: status === "active",
  });
  const response = await request(app).put(`/api/coach/athletes/${athlete.id}/plans/${plan.id}`)
    .set("Authorization", token(coach))
    .send({
      name: "Cambios incompletos",
      durationWeeks: 4,
      startDate: today,
      scheduleMode: "fixed",
      weeklySchedule: Array.from({ length: 7 }, (_, index) => ({
        dayIndex: index + 1,
        type: [3, 4].includes(index) ? "training" : "rest",
        sourceRoutineId: index === 3 ? "source-legs" : undefined,
      })),
    })
    .expect(409);
  expect(response.body.error).toMatch(/sigue vigente/);
  const unchanged = await TrainingPlan.findById(plan.id).lean();
  expect(unchanged).toMatchObject({ name: plan.name, status });
  expect(unchanged.weeklySchedule).toHaveLength(1);
  expect(await Routine.findById(routine.id).lean()).toMatchObject({
    isArchived: status !== "active", isAvailableForTraining: status === "active",
  });
});


test("conserva la evaluación anterior con un plan activo y rechaza enviarla antes del cierre", async () => {
  const settings = { ...policy({ finalEvaluation: { enabled: true } }), useCoachDefaults: false };
  const previous = await TrainingPlan.create({
    name: "Primer bloque", athleteId: athlete.id, coachId: coach.id,
    startDate: "2026-09-01", durationWeeks: 4, status: "completed", followUp: settings,
    weeklySchedule: plan.weeklySchedule,
  });
  await TrainingPlan.updateOne({ _id: plan.id }, { $set: { followUp: settings } });
  const as = (method, path) => request(app)[method](path).set("Authorization", token(athlete));
  const initial = await as("get", "/api/dashboard/bootstrap/core?today=2026-10-29").expect(200);
  expect(initial.body.activePlan._id).toBe(plan.id);
  expect(initial.body.followUp.missions).toContainEqual(expect.objectContaining({
    type: "final_evaluation", planId: previous.id, planName: "Primer bloque", completed: false,
  }));
  const evaluate = (planId) => as("post", "/api/assessments/final")
    .send({ planId, answers: { progress: 4, goalReached: "partly" } });
  await evaluate(plan.id).expect(409);
  await evaluate(previous.id).expect(201);
  const day = trainingPlanDayBoundary().toISOString().slice(0, 10);
  const after = await as("get", `/api/dashboard/bootstrap/core?today=${day}`).expect(200);
  expect(after.body.followUp.missions).toContainEqual(expect.objectContaining({
    planId: previous.id, completed: true,
  }));
});

test("filtra y pagina el historial completo, incluidos registros fuera de la ficha", async () => {
  const entries = Array.from({ length: 16 }, (_, i) => ({
    ownerId: athlete.id,
    dateKey: `2026-10-${String(i + 1).padStart(2, "0")}`,
    weightKg: 70 + i,
    recordedBy: athlete.id,
  }));
  await WeightEntry.insertMany(entries);
  const path = `/api/coach/athletes/${athlete.id}/follow-up/weights`;
  const read = (query) => request(app).get(path + query).set("Authorization", token(coach));
  const historic = await read("?from=2026-10-01&to=2026-10-03").expect(200);
  expect(historic.body.total).toBe(3);
  expect(historic.body.items.map((record) => record.weightKg)).toEqual([72, 71, 70]);
  const page = await read("?page=2").expect(200);
  expect(page.body.items).toHaveLength(6);
  expect(page.body.items.at(-1).previousWeightKg).toBe(73);
  await request(app).get(path).set("Authorization", token(athlete)).expect(403);
});

test("una revisión atrasada se conserva y el coach puede registrarla sin cambiar el plan", async () => {
  const day = trainingPlanDayBoundary();
  const start = new Date(day);
  start.setUTCDate(start.getUTCDate() - 10);
  const current = await TrainingPlan.findById(plan.id);
  current.startDate = start;
  current.followUp = { ...policy({ review: { enabled: true, intervalWeeks: 1, leadDays: 1 } }), useCoachDefaults: false };
  await current.save();
  const path = `/api/coach/athletes/${athlete.id}`;
  const as = (method, endpoint) => request(app)[method](endpoint).set("Authorization", token(coach));
  const result = await as("get", `${path}/overview`).expect(200);
  const review = result.body.plans[0].review;
  expect(review).toMatchObject({ daysRemaining: -4, inWindow: true });
  const send = () => as("post", `${path}/plans/${plan.id}/review`).send({ dueDate: review.dueDate });
  await send().expect(200);
  await send().expect(200);
  const updated = await as("get", `${path}/overview`).expect(200);
  expect(updated.body.plans[0].review).toMatchObject({ daysRemaining: 3, inWindow: false });
  expect(updated.body.plans[0].status).toBe("active");
});
