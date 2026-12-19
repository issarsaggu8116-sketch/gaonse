import express from "express";
import {
  renderPaymentPage,
  createWebWalletOrder,
  verifyWebWalletPayment,
} from "../controllers/paymentPageController.js";
import { isAuthenticated } from "../middlewares/auth.js";

const router = express.Router();

router.get("/", renderPaymentPage);
router.post("/api/create-order", isAuthenticated, createWebWalletOrder);
router.post("/api/verify-payment", isAuthenticated, verifyWebWalletPayment);

export default router;
