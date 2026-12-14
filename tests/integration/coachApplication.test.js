import crypto from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";
import request from "supertest";
import app from "../../src/app.js";
import User from "../../src/models/User.js";
import { resetAuthenticationUserCache } from "../../src/services/authenticationUserCache.js";

let database;
const previousSecret = process.env.JWT_SECRET;
beforeAll(async () => {
  process.env.JWT_SECRET = crypto.randomBytes(48).toString("hex");
  database = await MongoMemoryServer.create();
  await mongoose.connect(database.getUri("rirfit_coach_application_test"));
  await User.init();
});
afterAll(async () => {
  await mongoose.disconnect();
  await database?.stop();
  if (previousSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = previousSecret;
});
beforeEach(async () => {
  resetAuthenticationUserCache();
  await User.deleteMany({});
});
const account = (extra = {}) =>
  User.create({
    name: "Beta User",
    email: `${crypto.randomUUID()}@example.invalid`,
    password: crypto.randomBytes(32).toString("hex"),
    activeSessions: [{ sessionId: "coach-test" }],
    ...extra,
  });
const token = (user) =>
  `Bearer ${jwt.sign({ id: user.id, sid: "coach-test" }, process.env.JWT_SECRET, { expiresIn: "5m" })}`;
const application = {
  experience: "Tengo cinco años de experiencia",
  intendedUse: "Planificar las rutinas de mis alumnos",
};
const submit = (user, payload = application) =>
  request(app)
    .post("/api/users/coach-application")
    .set("Authorization", token(user))
    .send(payload);
const review = (admin, user, decision, reason = "") =>
  request(app)
    .patch(`/api/users/${user.id}`)
    .set("Authorization", token(admin))
    .send({ coachApplicationDecision: decision, reason });

test("a request stays an athlete, is visible to the admin and persists through session refresh", async () => {
  const user = await account();
  const admin = await account({ role: "Admin" });
  await submit(user, {
    ...application,
    role: "Entrenador",
    coachApplication: { status: "approved" },
  }).expect(201);
  const me = await request(app)
    .get("/api/auth/me")
    .set("Authorization", token(user))
    .expect(200);
  expect(me.body.user.role).toBe("Cliente");
  expect(me.body.user.coachApplication.status).toBe("pending");
  const list = await request(app)
    .get("/api/users")
    .set("Authorization", token(admin))
    .expect(200);
  expect(
    list.body.find((row) => row._id === user.id).coachApplication.experience,
  ).toBe(application.experience);
  await submit(user).expect(409);
});

test("clients cannot grant themselves coach access or review requests", async () => {
  const user = await account({ onboarding: { status: "pending" } });
  await request(app)
    .patch("/api/auth/onboarding/account-type")
    .set("Authorization", token(user))
    .send({ accountType: "coach" })
    .expect(403);
  await request(app)
    .patch("/api/auth/onboarding/coach")
    .set("Authorization", token(user))
    .send({ name: "Beta User", username: "beta_user" })
    .expect(403);
  await submit(user).expect(201);
  await review(user, user, "approved").expect(403);
  expect((await User.findById(user.id)).role).toBe("Cliente");
});

test.each([[null, undefined, undefined], [68.5, "female", 45]])("independent onboarding preserves weight (%s) and accepts profile preferences", async (weight, sex, preferredSessionMinutes) => {
  const user = await account({
    onboarding: { accountType: "athlete", status: "pending" },
    profile: { weight, height: null },
  });
  const payload = {
    name: "Beta User",
    username: "beta_user",
    goal: "mantenimiento",
    experienceLevel: "beginner",
    weeklyFrequency: 3,
    ...(sex ? { sex } : {}),
    ...(preferredSessionMinutes ? { preferredSessionMinutes } : {}),
    ...(sex ? { musclePriorities: ["arms", "legs"], bodyBuild: "medium", targetWeight: 66, birthDate: "2000-02-29", dailyLifestyle: "sedentary", activityLevel: "3-4" } : {}),
  };
  if (sex) {
    await request(app)
      .patch("/api/auth/onboarding")
      .set("Authorization", token(user))
      .send({ ...payload, birthDate: "2001-02-29", targetWeight: 501 })
      .expect(400);
  }
  const result = await request(app)
    .patch("/api/auth/onboarding")
    .set("Authorization", token(user))
    .send(payload)
    .expect(200);

  expect(result.body.user.onboarding.status).toBe("complete");
  expect(result.body.user).not.toHaveProperty("onboardingSex");
  const saved = await User.findById(user.id);
  expect(saved.profile.weight).toBe(weight);
  expect(saved.profile.height).toBeNull();
  expect(saved.profile.preferredSessionMinutes).toBe(preferredSessionMinutes);
  expect(saved.profile.musclePriorities).toEqual(sex ? ["arms", "legs"] : undefined);
  expect(saved.profile.bodyBuild).toBe(sex ? "medium" : undefined);
  expect(saved.profile.targetWeight).toBe(sex ? 66 : undefined);
  expect(saved.profile.birthDate).toBe(sex ? "2000-02-29" : "");
  expect(saved.profile.dailyLifestyle).toBe(sex ? "sedentary" : undefined);
  expect(saved.profile.activityLevel).toBe(sex ? "3-4" : undefined);
  expect((await User.findById(user.id).select("+onboardingSex")).onboardingSex).toBe(sex);
});

test("approval grants coach tools on the same account and cannot be applied twice", async () => {
  const user = await account();
  const admin = await account({ role: "Admin" });
  await submit(user).expect(201);
  const result = await review(admin, user, "approved").expect(200);
  expect(result.body.role).toBe("Entrenador");
  expect(result.body.coachApplication.status).toBe("approved");
  const saved = await User.findById(user.id);
  expect(saved.coachCode).toMatch(/^RIRFIT-/);
  expect(saved.coachApplication.reviewedBy).toBe(admin.id);
  const me = await request(app)
    .get("/api/auth/me")
    .set("Authorization", token(user))
    .expect(200);
  expect(me.body.user.role).toBe("Entrenador");
  await review(admin, user, "rejected", "Fuera de plazo").expect(409);
});

test("las cuentas nuevas ingresan con correo y los usuarios anteriores conservan su acceso", async () => {
  const password = "Rirfit-1234!";
  const email = "atleta@example.invalid";
  const verification = process.env.EMAIL_VERIFICATION_REQUIRED;
  process.env.EMAIL_VERIFICATION_REQUIRED = "false";
  try {
    const registration = await request(app).post("/api/auth/register")
      .send({ email, password, confirmPassword: password }).expect(201);
    expect(registration.body.user.username).toBeNull();
    const login = await request(app).post("/api/auth/login").send({ identifier: email, password }).expect(200);
    expect(login.body.user.id).toBe(registration.body.user.id);

    const existing = await account({ username: "atleta_anterior", password });
    await request(app).patch("/api/auth/onboarding").set("Authorization", token(existing)).send({
      name: "Bruno Andrés", username: "alias_intentado", goal: "mantenimiento",
      experienceLevel: "beginner", weeklyFrequency: 3,
    }).expect(200);
    const legacyLogin = await request(app).post("/api/auth/login")
      .send({ identifier: "atleta_anterior", password }).expect(200);
    expect(legacyLogin.body.user).toMatchObject({ id: existing.id, username: "atleta_anterior", name: "Bruno Andrés" });
  } finally {
    if (verification === undefined) delete process.env.EMAIL_VERIFICATION_REQUIRED;
    else process.env.EMAIL_VERIFICATION_REQUIRED = verification;
  }
});

test("una invitación vincula al atleta y una evaluación completa su perfil y guarda los detalles", async () => {
  const coach = await account({ role: "Entrenador" });
  const athlete = await account({ onboarding: { accountType: "athlete", status: "pending" } });
  await request(app).put("/api/coach/workflow-settings").set("Authorization", token(coach)).send({
    intakeQuestions: [
      { key: "weekly_availability", label: "¿Cuántos días?", type: "single_choice", options: ["2 días", "4 días"] },
      { key: "session_duration", label: "¿Cuánto dura tu sesión?", type: "single_choice", options: ["45 minutos", "75 minutos"] },
      { key: "custom_goal", label: "¿Qué buscas?", type: "multiple_choice", options: ["Fuerza", "Resistencia", "Aún no lo sé"], detailPrompt: "Añade una meta" },
    ],
  }).expect(200);
  const invitation = await request(app).post("/api/coach/invitations").set("Authorization", token(coach)).expect(201);
  const inviteToken = new URL(invitation.body.invitationUrl).pathname.split("/").pop();
  await request(app).post(`/api/coach/invitations/${inviteToken}/accept`).set("Authorization", token(athlete)).send({}).expect(200);
  const form = await request(app).get("/api/coach/intake-form").set("Authorization", token(athlete)).expect(200);
  const profile = {
    name: "Atleta Invitado", username: "atleta_inv", goal: "mantenimiento", experienceLevel: "beginner",
    weeklyFrequency: 3, weight: 68.5, height: 170, intakeSettingsVersion: form.body.version,
    sex: "female", bodyBuild: "medium", targetWeight: 66, birthDate: "2000-02-29",
    dailyLifestyle: "non_sedentary", activityLevel: "1-2", musclePriorities: ["legs"],
  };
  const availability = { key: "weekly_availability", value: "4 días" };
  const duration = { key: "session_duration", value: "75 minutos" };
  const send = (intakeAnswers) => request(app).patch("/api/auth/onboarding")
    .set("Authorization", token(athlete)).send({ ...profile, intakeAnswers });
  const incomplete = await send([availability, duration]).expect(400);
  expect(incomplete.body.code).toBe("INTAKE_REQUIRED_ANSWER");
  const contradictory = await send([availability, duration, { key: "custom_goal", value: ["Fuerza", "Aún no lo sé"] }]).expect(400);
  expect(contradictory.body.code).toBe("INTAKE_INVALID_CHOICE");
  const complete = await send([
    availability,
    duration,
    { key: "custom_goal", value: ["Fuerza", "Resistencia"], detail: "Completar mi primera carrera de 5 km" },
  ]).expect(200);
  expect(complete.body.user).toMatchObject({
    onboarding: { status: "complete" },
    profile: { weeklyFrequency: 4, preferredSessionMinutes: 75, bodyBuild: "medium",
      dailyLifestyle: "non_sedentary", activityLevel: "1-2", birthDate: "2000-02-29" },
    coachIntake: { status: "submitted", answers: [
      expect.objectContaining(availability),
      expect.objectContaining(duration),
      expect.objectContaining({ key: "custom_goal", value: ["Fuerza", "Resistencia"], detail: "Completar mi primera carrera de 5 km" }),
    ] },
  });
  const updatedForm = await request(app).get("/api/coach/intake-form").set("Authorization", token(athlete)).expect(200);
  expect(updatedForm.body.profileSex).toBe("female");
  await User.findByIdAndUpdate(athlete.id, { $set: { "profile.weight": 70 } });
  const overviewPath = `/api/coach/athletes/${athlete.id}/overview`;
  const overview = await request(app).get(overviewPath).set("Authorization", token(coach)).expect(200);
  expect(overview.body.athlete.intakeSummary).toMatchObject({ sex: "female", bodyBuild: "medium",
    height: 170, weight: 68.5, birthDate: "2000-02-29", dailyLifestyle: "non_sedentary", activityLevel: "1-2" });
  expect(overview.body.athlete.profile.weight).toBe(70);
  expect(overview.body.athlete).not.toHaveProperty("onboardingSex");
  const otherCoach = await account({ role: "Entrenador" });
  await request(app).get(overviewPath).set("Authorization", token(otherCoach)).expect(404);
});

test("rejection requires a reason, preserves the account and allows resubmission", async () => {
  const user = await account();
  const admin = await account({ role: "Admin" });
  await submit(user).expect(201);
  await review(admin, user, "rejected").expect(400);
  await review(
    admin,
    user,
    "rejected",
    "Necesitamos más detalle sobre tu experiencia",
  ).expect(200);
  const me = await request(app)
    .get("/api/auth/me")
    .set("Authorization", token(user))
    .expect(200);
  expect(me.body.user.role).toBe("Cliente");
  expect(me.body.user.coachApplication.reason).toContain("más detalle");
  await submit(user).expect(201);
  const saved = await User.findById(user.id);
  expect(saved.coachApplication.reviewedBy).toBeNull();
  expect(saved.coachApplication.reason).toBe("");
});

test("simultaneous reviews resolve a pending application only once", async () => {
  const user = await account();
  const admin = await account({ role: "Admin" });
  await submit(user).expect(201);
  const results = await Promise.all([
    review(admin, user, "approved"),
    review(admin, user, "rejected", "Cupo completo"),
  ]);
  expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
});

test("validates applications and restricts them to authenticated athletes", async () => {
  const user = await account();
  const coach = await account({ role: "Entrenador" });
  await submit(user, { experience: "corto", intendedUse: "corto" }).expect(400);
  await submit(coach).expect(403);
  await request(app)
    .post("/api/users/coach-application")
    .send(application)
    .expect(401);
  expect((await User.findById(user.id)).coachApplication.status).toBe("none");
});

test("approval ends an existing coach relationship on the same account", async () => {
  const coach = await account({ role: "Entrenador" });
  const user = await account({
    assignedTrainerId: coach.id,
    trainingMode: "coach_managed",
    profile: { weight: 71 },
  });
  const admin = await account({ role: "Admin" });
  await submit(user).expect(201);
  await review(admin, user, "approved").expect(200);
  const saved = await User.findById(user.id);
  expect(saved.assignedTrainerId).toBeNull();
  expect(saved.trainingMode).toBe("independent");
  expect(saved.profile.weight).toBe(71);
  expect(saved.email).toBe(user.email);
});

test("an inactive account cannot be approved", async () => {
  const user = await account();
  const admin = await account({ role: "Admin" });
  await submit(user).expect(201);
  await User.updateOne({ _id: user.id }, { $set: { isActive: false } });
  await review(admin, user, "approved").expect(409);
  expect((await User.findById(user.id)).role).toBe("Cliente");
});
