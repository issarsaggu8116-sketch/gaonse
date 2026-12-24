import { Order } from "../models/orderModel.js";
import { User } from "../models/userModel.js";
import { Inventory } from "../models/Inventory.js";

export const createOrder = async (req, res) => {
  try {
    const userId = req.user._id;
    const { items, address, total, type } = req.body;

    if (!items || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Cart empty",
      });
    }
    // CREATE ORDER
    const order = await Order.create({
      user: userId,
      items,
      address,
      total,
      type: "normal",
      status: "pending",
      date: new Date().toISOString(),
    });

    // Notify delivery backend for real-time socket emit
    try {
      const deliveryApiBase = process.env.DELIVERY_API_URL || "http://localhost:4001";
      const notifyHeaders = { "Content-Type": "application/json" };
      if (process.env.INTERNAL_API_SECRET) {
        notifyHeaders["x-internal-secret"] = process.env.INTERNAL_API_SECRET;
      }
      fetch(`${deliveryApiBase}/api/delivery/today-orders/notify`, {
        method: "POST",
        headers: notifyHeaders,
        body: JSON.stringify({ order }),
      }).catch((err) => console.log("Notify delivery error:", err.message));
    } catch (err) {
      console.log("Failed to notify delivery backend:", err.message);
    }

    // UPDATE INVENTORY PRODUCT-WISE IN ONE BULK WRITE
    const now = new Date();
    const bulkOps = items.map((item) => ({
      updateOne: {
        filter: { productId: item._id },
        update: {
          $setOnInsert: { productId: item._id },
          $set: {
            productName: item.name,
            lastOrderedAt: now,
          },
          $inc: {
            totalDemand: Number(item.qty),
            todayDemand: Number(item.qty),
            soldToday: Number(item.qty),
          },
        },
        upsert: true,
      },
    }));
    if (bulkOps.length > 0) {
      await Inventory.bulkWrite(bulkOps, { ordered: false });
    }

    res.status(201).json({
      success: true,
      message: "Order created successfully",
      order,
    });
  } catch (err) {
    console.log(err);

    res.status(500).json({
      success: false,
      message: "Order creation failed",
    });
  }
};

export const getMyOrders = async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 200);
    const page = Math.max(Number(req.query.page) || 1, 1);
    const skip = (page - 1) * limit;

    const orders = await Order.find({ user: req.user._id })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    res.json({ success: true, orders });
  } catch (err) {
    res.status(500).json({ message: "Failed to fetch orders" });
  }
};
