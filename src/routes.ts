import express from "express";
import authRoutes from "./modules/auth/routes";
import ridersRoutes from "./modules/riders/routes";
import trackingRoutes from "./modules/tracking/routes";
import orderRoutes from "./modules/orders/routes";
import paymentRoutes from "./modules/payments/routes";
import dispatchRoutes from "./modules/dispatch/routes";
import evalRoutes from "./modules/eval/routes";
import supportRoutes from "./modules/support/routes";
import adminRoutes from "./modules/support/admin-routes";

const router = express.Router();

router.use("/auth", authRoutes);
router.use("/riders", ridersRoutes);
router.use("/riders", dispatchRoutes);
router.use("/tracking", trackingRoutes);
router.use("/orders", orderRoutes);
router.use("/payments", paymentRoutes);
router.use("/dispatch", dispatchRoutes);
router.use("/eval", evalRoutes);
router.use("/support", supportRoutes);
router.use("/admin", adminRoutes);

export default router;