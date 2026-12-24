import express from "express";
import { isDeliveryAuth } from "../middlewares/isDeliveryAuth.js";
import {
  getZoneOrders,
  startDelivery,
  completeDelivery,
  approveOrder,
  getDailySummary,
  sendOrderOTP,
  getUnassignedZoneOrders,
  acceptOrder,
  notifyNewOrder,
} from "../controllers/deliveryOrderController.js";

const router = express.Router();

const verifyInternalSecret = (req, res, next) => {
  const expected = process.env.INTERNAL_API_SECRET;
  if (expected && req.headers["x-internal-secret"] !== expected) {
    return res.status(403).json({ message: "Forbidden" });
  }
  next();
};

router.get("/zone", isDeliveryAuth, getZoneOrders);
router.get("/unassigned", isDeliveryAuth, getUnassignedZoneOrders);
router.post("/notify", verifyInternalSecret, notifyNewOrder);
router.put("/accept/:id", isDeliveryAuth, acceptOrder);
router.put("/approve/:id", isDeliveryAuth, approveOrder);
router.put("/start/:id", isDeliveryAuth, startDelivery);
router.post("/send-otp/:id", isDeliveryAuth, sendOrderOTP);
router.put("/complete/:id", isDeliveryAuth, completeDelivery);
router.get("/summary", isDeliveryAuth, getDailySummary);

export default router;