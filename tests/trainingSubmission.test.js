import {
  buildTrainingRegistrationKey,
  normalizeTrainingDateKey,
  resolvePlannedTrainingSlot,
  validateTrainingSubmission,
} from "../src/utils/trainingSubmission.js";

describe("training submission", () => {
  test.each(["2026-02-31", "18/08/2026", "", null])(
    "rechaza una fecha invalida: %p",
    (value) => {
      expect(normalizeTrainingDateKey(value)).toBeNull();
    },
  );

  test("acepta una fecha calendario valida", () => {
    expect(normalizeTrainingDateKey("2026-08-18T23:00:00.000Z")).toBe(
      "2026-08-18",
    );
  });

  test("genera una clave estable para bloquear dobles envios", () => {
    expect(
      buildTrainingRegistrationKey({
        ownerId: "athlete_1",
        date: "2026-08-18",
        routineId: "routine_1",
      }),
    ).toBe("v1:athlete_1:2026-08-18:routine_1");
  });

  test("distingue por dia una rutina reutilizada en la misma semana", () => {
    const weeklySchedule = [
      {
        slotId: "lunes_lower_a",
        dayIndex: 1,
        type: "training",
        routineId: "lower_a",
      },
      {
        slotId: "miercoles_lower_a",
        dayIndex: 3,
        type: "training",
        routineId: "lower_a",
      },
    ];

    expect(
      resolvePlannedTrainingSlot({
        weeklySchedule,
        scheduleMode: "fixed",
        routineId: "lower_a",
        date: "2026-09-09",
      }),
    ).toMatchObject({ slotId: "miercoles_lower_a", dayIndex: 3 });
  });

  test("mantiene el bloque esperado cuando el plan es secuencial", () => {
    const weeklySchedule = [
      {
        slotId: "primera_lower_a",
        type: "training",
        routineId: "lower_a",
      },
      {
        slotId: "segunda_lower_a",
        type: "training",
        routineId: "lower_a",
      },
    ];

    expect(
      resolvePlannedTrainingSlot({
        weeklySchedule,
        scheduleMode: "sequential",
        cycleIndex: 1,
        routineId: "lower_a",
        date: "2026-09-09",
      }),
    ).toMatchObject({ slotId: "segunda_lower_a" });
  });

  test("rechaza un entrenamiento sin series registradas", () => {
    const result = validateTrainingSubmission({
      date: "2026-08-18",
      exercises: [{ sets: [{ entries: [{ done: false }] }] }],
    });

    expect(result).toMatchObject({
      ok: false,
      status: 422,
      code: "EMPTY_TRAINING",
    });
  });

  test("exige repeticiones enteras y conserva las fracciones del historial", () => {
    const entry = { done: true, weightKg: 20.5, reps: 8.5 };
    const exercise = { exerciseId: "lower", sets: [{ entries: [entry] }] };
    const submission = { date: "2026-08-18", exercises: [exercise] };
    expect(validateTrainingSubmission(submission)).toMatchObject({
      ok: false,
      status: 422,
      error: expect.stringContaining("número entero de repeticiones"),
    });
    expect(validateTrainingSubmission({
      ...submission,
      previousExercises: [exercise],
    })).toMatchObject({ ok: true });
    expect(validateTrainingSubmission({
      ...submission,
      exercises: [{ ...exercise, sets: [...exercise.sets, ...exercise.sets] }],
      previousExercises: [exercise],
    })).toMatchObject({ ok: false, status: 422 });
  });

  test("acepta una serie registrada aunque aun este incompleta", () => {
    const result = validateTrainingSubmission({
      date: "2026-08-18",
      exercises: [
        { sets: [{ entries: [{ done: false, weightKg: 20, reps: 8 }] }] },
      ],
    });

    expect(result.ok).toBe(true);
    expect(result.loadMetrics.recordedSets).toBe(1);
  });

  test.each([
    { weightKg: null, reps: 8, done: true },
    { weightKg: 20, reps: null, done: true },
    { weightKg: "abc", reps: 8, done: false },
    { weightKg: 20, reps: 0, done: true },
  ])(
    "rechaza una marca o valor inválido en una serie de fuerza (%o)",
    (entry) => {
      expect(
        validateTrainingSubmission({
          date: "2026-08-18",
          exercises: [{ loadType: "external", sets: [{ entries: [entry] }] }],
        }),
      ).toMatchObject({ ok: false, code: "INVALID_TRAINING_SET", status: 422 });
    },
  );

  test("normaliza una coma decimal y conserva los datos de una biserie parcial", () => {
    const result = validateTrainingSubmission({
      date: "2026-08-18",
      exercises: [
        {
          loadType: "external",
          sets: [
            {
              seriesType: "biserie",
              entries: [
                { kg: "17,5", reps: "8", done: true },
                { kg: 15, done: false },
              ],
            },
          ],
        },
      ],
    });
    expect(result).toMatchObject({
      ok: true,
      loadMetrics: { recordedSets: 1, completedSets: 0, recordedKg: 0 },
    });
    expect(result.exercises[0].sets[0]).toMatchObject({
      done: false,
      entries: [
        { weightKg: 17.5, reps: 8, done: true },
        { weightKg: 15, reps: null, done: false },
      ],
    });
  });

  test("acepta cero como carga adicional cuando se usa peso corporal", () => {
    const result = validateTrainingSubmission({
      date: "2026-09-14",
      exercises: [
        {
          exerciseName: "Fondos para pecho",
          loadType: "bodyweight",
          weightBasis: "additional",
          sets: [{ entries: [{ done: true, weightKg: 0, reps: 12 }] }],
        },
      ],
    });

    expect(result.ok).toBe(true);
    expect(result.loadMetrics.bodyweightSets).toBe(1);
  });

  test("rechaza una serie corporal completada sin peso explicito", () => {
    const result = validateTrainingSubmission({
      date: "2026-09-14",
      exercises: [
        {
          exerciseName: "Dominadas",
          loadType: "bodyweight",
          weightBasis: "additional",
          sets: [{ entries: [{ done: true, weightKg: null, reps: 8 }] }],
        },
      ],
    });

    expect(result).toMatchObject({
      ok: false,
      status: 422,
      code: "BODYWEIGHT_SET_INCOMPLETE",
    });
  });
});
