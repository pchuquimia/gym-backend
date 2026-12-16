import bcrypt from "bcrypt";
import mongoose from "mongoose";
import {
  getEffectiveSubscription,
  getEntitlements,
  SUBSCRIPTION_PLANS,
  SUBSCRIPTION_STATUSES,
} from "../utils/subscription.js";
import { maxArrayLength } from "./schemaValidation.js";
import { USERNAME_PATTERN } from "../utils/normalizeUsername.js";
import { PROFILE_AVATAR_IDS } from "../constants/profileAvatars.js";

export const USER_ROLES = ["Admin", "Entrenador", "Cliente"];
export const TRAINING_MODES = ["independent", "coach_managed"];
export const ONBOARDING_MUSCLE_PRIORITIES = ["arms", "chest", "core", "legs"];
export const ONBOARDING_BODY_BUILDS = ["slim", "medium", "broad"];
export const ONBOARDING_LIFESTYLES = ["sedentary", "non_sedentary"];
export const ONBOARDING_ACTIVITY_LEVELS = ["rarely", "1-2", "3-4", "5-7"];

const UserSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 80,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    username: {
      type: String,
      unique: true,
      sparse: true,
      lowercase: true,
      trim: true,
      minlength: 3,
      maxlength: 20,
      match: USERNAME_PATTERN,
      index: true,
    },
    password: {
      type: String,
      required: true,
      select: false,
    },
    googleSubject: {
      type: String,
      unique: true,
      sparse: true,
      index: true,
      select: false,
    },
    facebookSubject: {
      type: String,
      unique: true,
      sparse: true,
      index: true,
      select: false,
    },
    role: {
      type: String,
      enum: USER_ROLES,
      default: "Cliente",
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    isDemo: {
      type: Boolean,
      default: false,
      index: true,
    },
    adminTestAccountId: { type: mongoose.Schema.Types.ObjectId, default: null, select: false },
    testAccountOwnerId: { type: mongoose.Schema.Types.ObjectId, default: null, select: false },
    demoWorkspaceId: {
      type: String,
      default: null,
      index: true,
    },
    demoExpiresAt: {
      type: Date,
      default: null,
      index: true,
    },
    failedLoginAttempts: {
      type: Number,
      default: 0,
    },
    lockUntil: {
      type: Date,
      default: null,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    assignedTrainerId: {
      type: String,
      default: null,
      index: true,
    },
    trainingMode: {
      type: String,
      enum: TRAINING_MODES,
      default: "independent",
      index: true,
    },
    onboarding: {
      accountType: {
        type: String,
        enum: ["athlete", "coach"],
        default: undefined,
      },
      status: {
        type: String,
        enum: ["pending", "complete"],
        default: "complete",
      },
      completedAt: { type: Date, default: null },
    },
    onboardingSex: { type: String, enum: ["female", "male"], select: false },
    coachApplication: {
      status: {
        type: String,
        enum: ["none", "pending", "approved", "rejected"],
        default: "none",
      },
      experience: { type: String, trim: true, maxlength: 1500, default: "" },
      intendedUse: { type: String, trim: true, maxlength: 1500, default: "" },
      requestedAt: { type: Date, default: null },
      reviewedAt: { type: Date, default: null },
      reviewedBy: { type: String, default: null },
      reason: { type: String, trim: true, maxlength: 500, default: "" },
    },
    coachIntake: {
      coachId: { type: String, default: null },
      settingsVersion: { type: String, default: null },
      status: {
        type: String,
        enum: ["pending", "submitted"],
        default: "pending",
      },
      requestedAt: { type: Date, default: null },
      submittedAt: { type: Date, default: null },
      summary: {
        sex: { type: String, enum: ["female", "male"] },
        bodyBuild: { type: String, enum: ONBOARDING_BODY_BUILDS },
        birthDate: String,
        height: Number,
        weight: Number,
        dailyLifestyle: { type: String, enum: ONBOARDING_LIFESTYLES },
        activityLevel: { type: String, enum: ONBOARDING_ACTIVITY_LEVELS },
      },
      answers: {
        type: [
          {
            key: { type: String, required: true, maxlength: 50 },
            label: { type: String, required: true, maxlength: 180 },
            value: { type: mongoose.Schema.Types.Mixed, default: "" },
            detail: { type: String, trim: true, maxlength: 1000 },
          },
        ],
        default: [],
      },
    },
    coachCode: {
      type: String,
      default: undefined,
      unique: true,
      sparse: true,
      uppercase: true,
      trim: true,
    },
    subscription: {
      plan: { type: String, enum: SUBSCRIPTION_PLANS, default: "free" },
      status: {
        type: String,
        enum: SUBSCRIPTION_STATUSES,
        default: "active",
      },
      trialEndsAt: { type: Date, default: null },
      currentPeriodEnd: { type: Date, default: null },
      activatedAt: { type: Date, default: null },
      canceledAt: { type: Date, default: null },
      trialStartedAt: { type: Date, default: null },
      trialUsedAt: { type: Date, default: null },
      provider: {
        type: String,
        enum: ["manual", "stripe", "other"],
        default: "manual",
      },
      grantedBy: { type: String, default: null },
      externalCustomerId: { type: String, default: null, select: false },
      externalSubscriptionId: { type: String, default: null, select: false },
    },
    nutritionGoals: {
      type: new mongoose.Schema(
        {
          calories: { type: Number, required: true, min: 1, max: 99999 },
          protein: { type: Number, min: 1, max: 9999 },
          carbs: { type: Number, min: 1, max: 9999 },
          fat: { type: Number, min: 1, max: 9999 },
        },
        { _id: false },
      ),
      select: false,
    },
    profile: {
      birthDate: { type: String, default: "" },
      gender: { type: String, enum: ["", "female", "male"], default: "" },
      weight: { type: Number, default: 82.5 },
      targetWeight: { type: Number, min: 20, max: 500 },
      height: { type: Number, default: 181 },
      goal: {
        type: String,
        enum: ["volumen", "mantenimiento", "definicion"],
        default: "mantenimiento",
      },
      experienceLevel: {
        type: String,
        enum: ["beginner", "intermediate", "advanced"],
        default: "beginner",
      },
      weeklyFrequency: { type: Number, min: 1, max: 7, default: 3 },
      preferredSessionMinutes: { type: Number, enum: [15, 30, 45, 60, 75, 90] },
      bodyBuild: { type: String, enum: ONBOARDING_BODY_BUILDS },
      dailyLifestyle: { type: String, enum: ONBOARDING_LIFESTYLES },
      activityLevel: { type: String, enum: ONBOARDING_ACTIVITY_LEVELS },
      musclePriorities: { type: [{ type: String, enum: ONBOARDING_MUSCLE_PRIORITIES }], default: undefined },
      calories: { type: Number, default: 2500 },
      hydrationGoalMl: { type: Number, min: 500, max: 6000, default: 2500 },
      hydrationTrackingEnabled: { type: Boolean, default: false },
      personalTrackingSchedule: {
        weight: { type: Number, enum: [0, 1, 7, 14, 30], default: 0 },
        photos: { type: Number, enum: [0, 1, 7, 14, 30], default: 0 },
        measurements: { type: Number, enum: [0, 1, 7, 14, 30], default: 0 },
      },
      healthNotes: { type: String, trim: true, maxlength: 500, default: "" },
      units: { type: String, enum: ["metric", "imperial"], default: "metric" },
      language: { type: String, enum: ["es", "en"], default: "es" },
      privacy: {
        type: String,
        enum: ["público", "privado"],
        default: "público",
      },
      notifications: {
        workoutReminders: { type: Boolean, default: true },
        achievements: { type: Boolean, default: true },
        community: { type: Boolean, default: false },
      },
      avatarPhotoId: { type: String, default: "" },
      avatarId: { type: String, enum: ["", ...PROFILE_AVATAR_IDS], default: "" },
    },
    security: {
      biometricEnabled: { type: Boolean, default: true },
      twoFactorEnabled: { type: Boolean, default: false },
    },
    emailPreferences: {
      productUpdates: { type: Boolean, default: false },
      consentedAt: { type: Date, default: null },
    },
    passwordChangedAt: {
      type: Date,
      default: null,
    },
    passwordResetToken: {
      type: String,
      default: null,
      select: false,
    },
    passwordResetExpiresAt: {
      type: Date,
      default: null,
      select: false,
    },
    emailVerificationToken: {
      type: String,
      default: null,
      select: false,
    },
    emailVerificationExpiresAt: {
      type: Date,
      default: null,
      select: false,
    },
    emailVerificationRequired: {
      type: Boolean,
      default: false,
    },
    emailVerifiedAt: {
      type: Date,
      default: null,
    },
    activeSessions: {
      type: [
        {
          sessionId: { type: String, required: true },
          device: { type: String, default: "Dispositivo" },
          browser: { type: String, default: "Navegador" },
          os: { type: String, default: "" },
          ip: { type: String, default: "" },
          userAgent: { type: String, default: "" },
          createdAt: { type: Date, default: Date.now },
          lastSeenAt: { type: Date, default: Date.now },
        },
      ],
      validate: maxArrayLength(20, "Las sesiones activas"),
    },
  },
  { timestamps: true, versionKey: false },
);

UserSchema.pre("save", async function hashPassword(next) {
  if (!this.isModified("password")) return next();
  this.password = await bcrypt.hash(this.password, 12);
  next();
});

UserSchema.methods.comparePassword = function comparePassword(candidate) {
  return bcrypt.compare(candidate, this.password);
};

UserSchema.index({ role: 1, assignedTrainerId: 1, isActive: 1, name: 1 });

export const toSafeUserJSON = (user) => {
  const subscription = getEffectiveSubscription(user);
  return {
    id: String(user._id || user.id),
    name: user.name,
    email: user.email,
    username: user.username || null,
    role: user.role,
    trainingMode:
      user.role === "Cliente" && user.assignedTrainerId
        ? "coach_managed"
        : user.trainingMode || "independent",
    onboarding: {
      accountType: user.onboarding?.accountType || null,
      status: user.onboarding?.status || "complete",
      completedAt: user.onboarding?.completedAt || null,
    },
    coachIntake: {
      coachId: user.coachIntake?.coachId || null,
      settingsVersion: user.coachIntake?.settingsVersion || null,
      status: user.coachIntake?.status || "pending",
      requestedAt: user.coachIntake?.requestedAt || null,
      submittedAt: user.coachIntake?.submittedAt || null,
      answers: user.coachIntake?.answers || [],
    },
    coachApplication: {
      status: user.coachApplication?.status || "none",
      experience: user.coachApplication?.experience || "",
      intendedUse: user.coachApplication?.intendedUse || "",
      requestedAt: user.coachApplication?.requestedAt || null,
      reviewedAt: user.coachApplication?.reviewedAt || null,
      reason: user.coachApplication?.reason || "",
    },
    assignedTrainerId: user.assignedTrainerId || null,
    coachCode: ["Admin", "Entrenador"].includes(user.role)
      ? user.coachCode || null
      : null,
    isActive: user.isActive,
    isDemo: Boolean(user.isDemo),
    demoExpiresAt: user.isDemo ? user.demoExpiresAt || null : null,
    lastLoginAt: user.lastLoginAt,
    profile: user.profile,
    security: user.security,
    emailPreferences: user.emailPreferences,
    passwordChangedAt: user.passwordChangedAt,
    emailVerificationRequired: user.emailVerificationRequired,
    emailVerifiedAt: user.emailVerifiedAt,
    subscription,
    entitlements: getEntitlements(user),
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
};

UserSchema.methods.toSafeJSON = function toSafeJSON() {
  return toSafeUserJSON(this);
};

export default mongoose.model("User", UserSchema);
