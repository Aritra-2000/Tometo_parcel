import "dotenv/config";

process.env.PORT = process.env.PORT || "3000";
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://tomato:tomato@localhost:5432/tomato";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";
process.env.PAYMENT_WEBHOOK_SECRET = process.env.PAYMENT_WEBHOOK_SECRET || "whsec_aiopen_r2_test";
process.env.EVAL_ENABLED = process.env.EVAL_ENABLED || "true";
process.env.OFFER_TTL_SECONDS = process.env.OFFER_TTL_SECONDS || "30";
process.env.DISPATCH_RADIUS_METERS = process.env.DISPATCH_RADIUS_METERS || "5000";
process.env.RIDER_OFFLINE_AFTER_SECONDS = process.env.RIDER_OFFLINE_AFTER_SECONDS || "60";
process.env.RIDER_AVG_SPEED_KMPH = process.env.RIDER_AVG_SPEED_KMPH || "20";
process.env.NODE_ENV = process.env.NODE_ENV || "test";
