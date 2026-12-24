import express from "express";
import authRoutes from "./modules/auth/routes";
import ridersRoutes from "./modules/riders/routes";
import trackingRoutes from "./modules/tracking/routes";


const router = express.Router();

router.use("/auth", authRoutes);
router.use("/riders", ridersRoutes);
router.use("/tracking", trackingRoutes);

export default router;
