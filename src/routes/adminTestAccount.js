import crypto from "node:crypto";
import bcrypt from "bcrypt";
import { Router } from "express";
import { Types } from "mongoose";
import User from "../models/User.js";
import { deleteAccountData } from "../services/accountDeletionService.js";
import { invalidateAuthenticationUser } from "../services/authenticationUserCache.js";
import { bumpCacheVersion } from "../services/cacheService.js";

const router = Router();
const conflict = () => Object.assign(new Error("La cuenta de prueba cambió. Actualiza el panel."), { statusCode: 409 });
const accountInfo = (user) => user ? { id: String(user._id), email: user.email } : null;
const generatePassword = () => `Aa9!${crypto.randomBytes(24).toString("base64url")}`;

router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (req.user.isDemo) return res.status(403).json({ error: "Esta herramienta requiere una cuenta de administración propia." });
  next();
});

const loadAccount = async (adminId) => {
  const admin = await User.findById(adminId).select("+adminTestAccountId").lean();
  const accountId = admin?.adminTestAccountId || null;
  const account = accountId && await User.findOne({ _id: accountId, testAccountOwnerId: adminId, role: "Cliente" }, "email").lean();
  return { accountId, account };
};

router.get("/", async (req, res, next) => {
  try {
    const { account } = await loadAccount(req.user.id);
    res.json({ account: accountInfo(account) });
  } catch (error) {
    next(error);
  }
});

const prepareNewAccount = (adminId, previousAccountId, password) => {
  const _id = new Types.ObjectId();
  const account = {
    _id,
    name: "Atleta de prueba",
    email: `prueba-${_id}@rirfit.invalid`,
    password,
    role: "Cliente",
    testAccountOwnerId: adminId,
    onboarding: { accountType: "athlete", status: "pending" },
  };

  const save = async (session) => {
    const result = await User.updateOne(
      { _id: adminId, role: "Admin", isActive: true, isDemo: { $ne: true }, adminTestAccountId: previousAccountId },
      { $set: { adminTestAccountId: account._id } },
      { session },
    );
    if (!result.matchedCount) throw conflict();
    // Create a new document on each transaction attempt so the password hook always runs once.
    await User.create([account], { session });
  };
  return { account: accountInfo(account), save };
};

router.post("/", async (req, res, next) => {
  try {
    const { accountId, account } = await loadAccount(req.user.id);
    if (account) throw conflict();
    const password = generatePassword();
    const replacement = prepareNewAccount(req.user.id, accountId, password);
    await User.db.transaction(replacement.save);
    res.status(201).json({ account: replacement.account, password });
  } catch (error) {
    next(error);
  }
});

router.post("/reset", async (req, res, next) => {
  try {
    const { accountId, account } = await loadAccount(req.user.id);
    if (!account || req.body?.accountId !== String(accountId)) throw conflict();
    const password = generatePassword();
    const replacement = prepareNewAccount(req.user.id, accountId, password);
    const deleted = await deleteAccountData(accountId, {
      testAccountOwnerId: req.user.id,
      replaceAccount: replacement.save,
    });
    if (!deleted) throw conflict();
    if (deleted.formerCoachId) await bumpCacheVersion(`coach-portfolio:${deleted.formerCoachId}`);
    res.status(201).json({ account: replacement.account, password });
  } catch (error) {
    next(error);
  }
});

router.post("/access", async (req, res, next) => {
  try {
    const { accountId, account } = await loadAccount(req.user.id);
    if (!account || req.body?.accountId !== String(accountId)) throw conflict();
    const password = generatePassword();
    const hashedPassword = await bcrypt.hash(password, 12);
    const result = await User.updateOne(
      { _id: accountId, testAccountOwnerId: req.user.id, role: "Cliente" },
      { $set: { password: hashedPassword, failedLoginAttempts: 0, lockUntil: null, activeSessions: [], passwordChangedAt: new Date() } },
    );
    if (!result.matchedCount) throw conflict();
    invalidateAuthenticationUser(String(accountId));
    res.json({ account: accountInfo(account), password });
  } catch (error) {
    next(error);
  }
});

export default router;
