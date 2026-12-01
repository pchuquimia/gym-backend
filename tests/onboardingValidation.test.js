import { validationResult } from "express-validator";
import authRouter from "../src/routes/auth.js";

const onboardingRoute = authRouter.stack.find(
  (layer) => layer.route?.path === "/onboarding" && layer.route.methods.patch,
);
const validators = onboardingRoute.route.stack
  .map((layer) => layer.handle)
  .filter((middleware) => typeof middleware.run === "function");

const validateOnboarding = async (body, user = {}) => {
  const req = { body: { ...body }, user };
  for (const validator of validators) await validator.run(req);
  return validationResult(req).array();
};

const profile = {
  name: "Liz",
  username: "liz",
  goal: "volumen",
  experienceLevel: "beginner",
  weeklyFrequency: 5,
  weight: 59,
  height: 164,
};

describe("validación del perfil inicial", () => {
  test("permite completar el perfil independiente sin medidas", async () => {
    const { weight: _weight, height: _height, ...withoutMeasurements } = profile;
    expect(await validateOnboarding(withoutMeasurements)).toEqual([]);
  });

  test("valida una medida informada aunque la otra se omita", async () => {
    const { height: _height, ...withWeight } = profile;
    expect(await validateOnboarding(withWeight)).toEqual([]);
    expect(await validateOnboarding({ ...withWeight, weight: 0 })).toEqual([
      expect.objectContaining({ path: "weight" }),
    ]);
  });

  test("pide ambas medidas cuando el atleta está vinculado a un coach", async () => {
    const coachAthlete = { assignedTrainerId: "coach-1" };
    const { weight: _weight, height: _height, ...withoutMeasurements } = profile;
    expect(await validateOnboarding(withoutMeasurements, coachAthlete)).toEqual([
      expect.objectContaining({ path: "weight" }),
      expect.objectContaining({ path: "height" }),
    ]);
    expect(await validateOnboarding(profile, coachAthlete)).toEqual([]);
  });
  test("acepta el valor vacío enviado por clientes antiguos sin cuestionario", async () => {
    expect(
      await validateOnboarding({ ...profile, intakeSettingsVersion: "" }),
    ).toEqual([]);
  });

  test("sigue rechazando versiones de evaluación demasiado largas", async () => {
    const errors = await validateOnboarding({
      ...profile,
      intakeSettingsVersion: "x".repeat(81),
    });
    expect(errors).toEqual([
      expect.objectContaining({ path: "intakeSettingsVersion" }),
    ]);
  });
});
