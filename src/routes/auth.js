import { isPersonalTrackingSchedule } from "../utils/personalTracking.js";
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { body, validationResult } from "express-validator";
import validator from "validator";
import {
  changePassword,
  completeCoachOnboarding,
  completeOnboarding,
  deleteAccount,
  demoLogin,
  demoStatus,
  devAdminLogin,
  getProfile,
  getProfileSummary,
  getSessions,
  googleCallback,
  googleLogin,
  googlePrepare,
  facebookCallback,
  facebookLogin,
  login,
  logout,
  logoutAll,
  me,
  register,
  requestEmailVerification,
  requestPasswordReset,
  resetPassword,
  selectOnboardingAccountType,
  updateProfile,
  updateAccount,
  updateSecurity,
  verifyEmail,
} from "../controllers/authController.js";
import { protect } from "../middleware/authMiddleware.js";
import { passwordRules, validate } from "../middleware/validate.js";
import { isDevelopmentAdminRouteEnabled } from "../config/security.js";
import { normalizeAuthEmail } from "../utils/normalizeAuthEmail.js";
import { PROFILE_AVATAR_IDS } from "../constants/profileAvatars.js";
import { ONBOARDING_ACTIVITY_LEVELS, ONBOARDING_BODY_BUILDS, ONBOARDING_LIFESTYLES, ONBOARDING_MUSCLE_PRIORITIES } from "../models/User.js";
import {
  isValidUsername,
  normalizeUsername,
  USERNAME_PATTERN,
} from "../utils/normalizeUsername.js";

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skip: () => process.env.NODE_ENV !== "production",
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiados intentos. Intenta mas tarde." },
});

const demoLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiados accesos demo. Espera unos minutos." },
});

const emailRule = () =>
  body("email")
    .trim()
    .isEmail()
    .withMessage("Email invalido")
    .customSanitizer(normalizeAuthEmail);

const usernameRule = () =>
  body("username")
    .trim()
    .customSanitizer(normalizeUsername)
    .matches(USERNAME_PATTERN)
    .withMessage(
      "El usuario debe tener entre 3 y 20 caracteres: letras, números o guion bajo",
    );

const loginIdentifierRule = () =>
  body("identifier")
    .customSanitizer((value, { req }) => value ?? req.body.email)
    .trim()
    .notEmpty()
    .custom((value) =>
      value.includes("@") ? validator.isEmail(value) : isValidUsername(value),
    )
    .withMessage("Usuario o correo invalido")
    .customSanitizer((value) =>
      value.includes("@")
        ? normalizeAuthEmail(value)
        : normalizeUsername(value),
    );

const validateLogin = (req, res, next) => {
  const errors = validationResult(req);
  if (errors.isEmpty()) return next();
  return res.status(401).json({ error: "Credenciales inválidas" });
};

if (isDevelopmentAdminRouteEnabled()) {
  router.post("/dev-admin", devAdminLogin);
}
router.get("/demo/status", demoStatus);
router.post(
  "/demo",
  demoLimiter,
  [
    body("role")
      .isIn(["athlete", "coach", "admin"])
      .withMessage("Rol demo invalido"),
    validate,
  ],
  demoLogin,
);

router.post(
  "/register",
  authLimiter,
  [
    body("name")
      .optional()
      .trim()
      .isLength({ min: 2, max: 80 })
      .withMessage("Nombre invalido"),
    usernameRule(),
    emailRule(),
    body("password")
      .isString()
      .matches(passwordRules.pattern)
      .withMessage(passwordRules.message),
    body("confirmPassword")
      .custom((value, { req }) => value === req.body.password)
      .withMessage("Las contrasenas no coinciden"),
    body("emailMarketingConsent")
      .optional()
      .isBoolean()
      .withMessage("Preferencia de correo invalida")
      .toBoolean(),
    body("coachInvitationToken")
      .optional()
      .isString()
      .matches(/^[A-Za-z0-9_-]{43}$/)
      .withMessage("Invitacion de coach invalida"),
    validate,
  ],
  register,
);

router.post(
  "/login",
  authLimiter,
  [
    loginIdentifierRule(),
    body("password").isString().notEmpty().withMessage("Contrasena requerida"),
    body("remember").optional().isBoolean().toBoolean(),
    validateLogin,
  ],
  login,
);
router.post("/google/callback", authLimiter, googleCallback);
router.get("/google/prepare", authLimiter, googlePrepare);
router.post(
  "/google",
  authLimiter,
  [
    body("credential")
      .isString()
      .isLength({ min: 100, max: 10000 })
      .withMessage("Credencial de Google invalida"),
    body("emailMarketingConsent")
      .optional()
      .isBoolean()
      .withMessage("Preferencia de correo invalida")
      .toBoolean(),
    body("remember").optional().isBoolean().toBoolean(),
    validate,
  ],
  googleLogin,
);
router.get("/facebook", authLimiter, facebookLogin);
router.get("/facebook/callback", authLimiter, facebookCallback);
router.post(
  "/verify-email",
  authLimiter,
  [
    body("token").isString().notEmpty().withMessage("Token requerido"),
    validate,
  ],
  verifyEmail,
);
router.post(
  "/resend-verification",
  authLimiter,
  [emailRule(), validate],
  requestEmailVerification,
);

router.post(
  "/forgot-password",
  authLimiter,
  [emailRule(), validate],
  requestPasswordReset,
);
router.post(
  "/reset-password",
  authLimiter,
  [
    body("token").isString().notEmpty().withMessage("Token requerido"),
    body("password")
      .isString()
      .matches(passwordRules.pattern)
      .withMessage(passwordRules.message),
    body("confirmPassword")
      .custom((value, { req }) => value === req.body.password)
      .withMessage("Las contraseñas no coinciden"),
    validate,
  ],
  resetPassword,
);

router.post("/logout", logout);
router.get("/me", protect, me);
router.get("/profile", protect, getProfile);
router.get("/profile-summary", protect, getProfileSummary);
router.delete(
  "/account",
  authLimiter,
  protect,
  [
    body("email").trim().isEmail().withMessage("Correo inválido"),
    body("password").optional().isString().withMessage("Contraseña inválida"),
    body("confirmation")
      .equals("ELIMINAR")
      .withMessage("Escribe ELIMINAR para confirmar"),
    validate,
  ],
  deleteAccount,
);
router.patch(
  "/account",
  protect,
  [
    body("name")
      .optional()
      .trim()
      .isLength({ min: 2, max: 80 })
      .withMessage("Nombre inválido"),
    body("email")
      .optional()
      .trim()
      .isEmail()
      .withMessage("Email inválido")
      .normalizeEmail(),
    body("birthDate").optional().isString().withMessage("Fecha inválida"),
    body("weight")
      .optional({ nullable: true })
      .isFloat({ min: 20, max: 500 })
      .withMessage("Peso inválido"),
    body("height")
      .optional({ nullable: true })
      .isFloat({ min: 80, max: 250 })
      .withMessage("Altura inválida"),
    body("avatarPhotoId")
      .optional()
      .isString()
      .withMessage("Foto de perfil inválida"),
    body("avatarId").optional().isString().bail().isIn(["", ...PROFILE_AVATAR_IDS]).withMessage("Avatar de perfil inválido"),
    body("gender").optional().isString().bail().isIn(["", "female", "male"]).withMessage("Género inválido"),
    validate,
  ],
  updateAccount,
);
router.patch(
  "/profile",
  protect,
  [
    body("birthDate").optional().isString().withMessage("Fecha inválida"),
    body("weight")
      .optional({ nullable: true })
      .isFloat({ min: 0 })
      .withMessage("Peso inválido"),
    body("height")
      .optional({ nullable: true })
      .isFloat({ min: 0 })
      .withMessage("Altura inválida"),
    body("goal")
      .optional()
      .isIn(["volumen", "mantenimiento", "definicion"])
      .withMessage("Objetivo inválido"),
    body("experienceLevel")
      .optional()
      .isIn(["beginner", "intermediate", "advanced"])
      .withMessage("Nivel de experiencia invalido"),
    body("weeklyFrequency")
      .optional()
      .isInt({ min: 1, max: 7 })
      .withMessage("Frecuencia semanal invalida")
      .toInt(),
    body("calories")
      .optional()
      .isFloat({ min: 0 })
      .withMessage("Calorías inválidas"),
    body("hydrationTrackingEnabled")
      .optional()
      .custom((value) => typeof value === "boolean")
      .withMessage("Preferencia de registro de agua inválida"),
    body("personalTrackingSchedule")
      .optional()
      .custom(isPersonalTrackingSchedule)
      .withMessage("Frecuencia de bienestar y progreso inválida"),
    body("units")
      .optional()
      .isIn(["metric", "imperial"])
      .withMessage("Unidades inválidas"),
    body("privacy")
      .optional()
      .isIn(["público", "privado"])
      .withMessage("Privacidad inválida"),
    body("notifications")
      .optional()
      .isObject()
      .withMessage("Notificaciones inválidas"),
    body("avatarPhotoId")
      .optional()
      .isString()
      .withMessage("Foto de perfil inválida"),
    body("avatarId").optional().isString().bail().isIn(["", ...PROFILE_AVATAR_IDS]).withMessage("Avatar de perfil inválido"),
    body("gender").optional().isString().bail().isIn(["", "female", "male"]).withMessage("Género inválido"),
    validate,
  ],
  updateProfile,
);
router.patch(
  "/onboarding/account-type",
  protect,
  [
    body("accountType")
      .isIn(["athlete", "coach"])
      .withMessage("Tipo de cuenta invalido"),
    validate,
  ],
  selectOnboardingAccountType,
);
router.patch(
  "/onboarding/coach",
  protect,
  [
    body("name")
      .trim()
      .isLength({ min: 2, max: 80 })
      .withMessage("Nombre invalido"),
    usernameRule(),
    validate,
  ],
  completeCoachOnboarding,
);
router.patch(
  "/onboarding",
  protect,
  [
    body("name")
      .trim()
      .isLength({ min: 2, max: 80 })
      .withMessage("Nombre invalido"),
    usernameRule(),
    body("sex").optional().isString().bail().isIn(["female", "male"]).withMessage("Sexo inválido"),
    body("preferredSessionMinutes").optional()
      .custom((value) => [15, 30, 45, 60, 90].includes(value))
      .withMessage("Duración por sesión inválida"),
    body("bodyBuild").optional().isString().bail().isIn(ONBOARDING_BODY_BUILDS).withMessage("Complexión inválida"),
    body("dailyLifestyle").optional().isString().bail().isIn(ONBOARDING_LIFESTYLES).withMessage("Estilo de vida inválido"),
    body("activityLevel").optional().isString().bail().isIn(ONBOARDING_ACTIVITY_LEVELS).withMessage("Nivel de actividad inválido"),
    body("musclePriorities").optional()
      .custom((value) => Array.isArray(value) && value.length > 0 &&
        new Set(value).size === value.length && value.every((item) => ONBOARDING_MUSCLE_PRIORITIES.includes(item)))
      .withMessage("Selecciona zonas musculares válidas"),
    body("goal")
      .isIn(["volumen", "mantenimiento", "definicion"])
      .withMessage("Objetivo invalido"),
    body("experienceLevel")
      .isIn(["beginner", "intermediate", "advanced"])
      .withMessage("Nivel de experiencia invalido"),
    body("weeklyFrequency")
      .isInt({ min: 1, max: 7 })
      .withMessage("Frecuencia semanal invalida")
      .toInt(),
    body("weight")
      .if((value, { req }) =>
        value !== undefined || Boolean(req.user?.assignedTrainerId),
      )
      .isFloat({ min: 20, max: 500 })
      .withMessage("Peso invalido")
      .toFloat(),
    body("height")
      .if((value, { req }) =>
        value !== undefined || Boolean(req.user?.assignedTrainerId),
      )
      .isFloat({ min: 80, max: 250 })
      .withMessage("Altura invalida")
      .toFloat(),
    body("targetWeight").optional().isFloat({ min: 20, max: 500 })
      .withMessage("Peso objetivo inválido").toFloat(),
    body("birthDate").optional().isString().bail()
      .matches(/^\d{4}-\d{2}-\d{2}$/).bail()
      .isISO8601({ strict: true }).bail()
      .custom((value) => value >= "1900-01-01" && value <= new Date().toISOString().slice(0, 10))
      .withMessage("Fecha de nacimiento inválida"),
    body("healthNotes")
      .optional({ checkFalsy: true })
      .isString()
      .trim()
      .isLength({ max: 500 })
      .withMessage("La información de salud es demasiado extensa"),
    body("intakeAnswers")
      .optional()
      .isArray({ max: 30 })
      .withMessage("Las respuestas de evaluacion no son validas"),
    body("intakeAnswers.*.key")
      .optional()
      .isString()
      .isLength({ min: 1, max: 50 }),
    body("intakeSettingsVersion")
      .optional()
      .isString()
      .isLength({ max: 80 })
      .withMessage("La versiÃ³n de la evaluaciÃ³n no es vÃ¡lida"),
    validate,
  ],
  completeOnboarding,
);
router.patch(
  "/security",
  protect,
  [
    body("biometricEnabled")
      .optional()
      .isBoolean()
      .withMessage("Valor inválido"),
    body("twoFactorEnabled")
      .optional()
      .isBoolean()
      .withMessage("Valor inválido"),
    validate,
  ],
  updateSecurity,
);
router.post(
  "/change-password",
  protect,
  [
    body("currentPassword")
      .isString()
      .notEmpty()
      .withMessage("Contraseña actual requerida"),
    body("password")
      .isString()
      .matches(passwordRules.pattern)
      .withMessage(passwordRules.message),
    body("confirmPassword")
      .custom((value, { req }) => value === req.body.password)
      .withMessage("Las contraseñas no coinciden"),
    validate,
  ],
  changePassword,
);
router.get("/sessions", protect, getSessions);
router.post("/logout-all", protect, logoutAll);

export default router;
