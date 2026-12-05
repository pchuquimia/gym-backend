import { Router } from "express";
import { protect } from "../middleware/authMiddleware.js";
import UserNotification from "../models/UserNotification.js";
import User from "../models/User.js";

const router = Router();
router.use(protect);

router.get("/", async (req, res, next) => {
  try {
    const visible = { userId: req.user.id };
    if (req.user.role === "Cliente") {
      // The coach may have changed since the session user was cached.
      const athlete = await User.findById(req.user.id)
        .select("assignedTrainerId")
        .lean();
      const coachId = athlete?.assignedTrainerId;
      visible.$or = [
        { type: { $ne: "coach_message" } },
        ...(coachId ? [{ type: "coach_message", peerId: String(coachId) }] : []),
      ];
    }
    const [notifications, unread] = await Promise.all([
      UserNotification.find(visible)
        .sort({ createdAt: -1 })
        .limit(30)
        .lean(),
      UserNotification.countDocuments({ ...visible, readAt: null }),
    ]);
    res.set("Cache-Control", "no-store");
    res.json({
      notifications,
      unread,
    });
  } catch (error) {
    next(error);
  }
});

router.post("/read", async (req, res, next) => {
  try {
    await UserNotification.updateMany(
      { userId: req.user.id, readAt: null },
      { $set: { readAt: new Date() } },
    );
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

export default router;
