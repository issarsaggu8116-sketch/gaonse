import cron from "node-cron";
import { Subscription } from "../models/Subscriptions.js";
import { Order } from "../models/Order.js";
import { Product } from "../models/Product.js";
import { Setting } from "../models/Setting.js";

const DEFAULT_MORNING_DEADLINE = "00:00";
const DEFAULT_EVENING_DEADLINE = "14:00";

const parseTimeToMinutes = (timeStr, fallback) => {
  const value =
    typeof timeStr === "string" && timeStr.includes(":")
      ? timeStr.trim()
      : fallback;
  const [hStr, mStr] = value.split(":");
  const hours = Number(hStr);
  const minutes = Number(mStr);

  if (
    Number.isInteger(hours) &&
    Number.isInteger(minutes) &&
    hours >= 0 &&
    hours <= 23 &&
    minutes >= 0 &&
    minutes <= 59
  ) {
    return hours * 60 + minutes;
  }

  const [fh, fm] = fallback.split(":").map(Number);
  return fh * 60 + fm;
};

const getCityFilter = (cityId) => {
  const cityStr = cityId.toString();
  return {
    $or: [
      { "address.city": cityId },
      { "address.city": cityStr },
      { "address.city._id": cityId },
      { "address.city._id": cityStr },
    ],
  };
};

export const generateSubscriptionOrdersInternal = async (
  targetDeliveryTime,
  cityId = null
) => {
  try {
    const now = new Date();
    const slot =
      targetDeliveryTime || (now.getHours() < 12 ? "morning" : "evening");

    const dayMap = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
    const todayDay = dayMap[now.getDay()];
    const todayDate = now.getDate();

    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const endOfDay = new Date();
    endOfDay.setHours(23, 59, 59, 999);

    const deliveryTimeFilter =
      slot === "morning"
        ? {
            $or: [
              { deliveryTime: "morning" },
              { deliveryTime: { $exists: false } },
              { deliveryTime: null },
            ],
          }
        : { deliveryTime: "evening" };

    const andConditions = [
      deliveryTimeFilter,
      {
        $or: [
          { type: "days", days: todayDay },
          { type: "dates", dates: todayDate },
        ],
      },
    ];

    if (cityId) {
      andConditions.push(getCityFilter(cityId));
    }

    const subscriptions = await Subscription.find({
      status: "active",
      isDeleted: false,
      $and: andConditions,
    }).populate("product");

    // Group subscriptions by user and deliveryTime
    const userGroups = {};

    for (const sub of subscriptions) {
      if (!sub.user || !sub.product) continue;

      const userId = sub.user.toString();
      const deliveryTime = sub.deliveryTime || slot;
      const key = `${userId}_${deliveryTime}`;

      if (!userGroups[key]) {
        userGroups[key] = {
          user: sub.user,
          deliveryTime,
          address: sub.address,
          subscriptions: []
        };
      }
      userGroups[key].subscriptions.push(sub);
    }

    let createdCount = 0;

    for (const key of Object.keys(userGroups)) {
      const group = userGroups[key];

      // Check if a subscription order already exists today for this user and deliveryTime
      const alreadyExists = await Order.findOne({
        user: group.user,
        type: "suborder",
        createdAt: { $gte: startOfDay, $lte: endOfDay },
        deliveryTime: group.deliveryTime
      });

      if (alreadyExists) continue;

      const items = group.subscriptions.map((s) => ({
        _id: String(s.product._id),
        name: s.product.name,
        price: s.product.price || 0,
        qty: s.quantity
      }));

      const total = items.reduce((sum, item) => sum + item.price * item.qty, 0);

      const order = await Order.create({
        user: group.user,
        items,
        address: group.address,
        total,
        type: "suborder",
        status: "pending",
        deliveredBy: null,
        deliveryTime: group.deliveryTime,
        date: new Date().toISOString()
      });

      // Notify partners in this zone via global socket server
      if (global.io) {
        const zoneId = group.address.zone._id?.toString() || group.address.zone.toString();
        global.io.to(zoneId).emit("newOrder", order);
      }

      createdCount++;
    }

    console.log(`🥛 ${slot} Subscription Orders Created in orders: ${createdCount}`);
  } catch (err) {
    console.log("SUBSCRIPTION CRON ERROR:", err.message);
  }
};

const runScheduledSubscriptionJobs = async ({ isStartup = false } = {}) => {
  try {
    const now = new Date();
    const nowMinutes = now.getHours() * 60 + now.getMinutes();

    const settings = await Setting.find({});

    if (!settings || settings.length === 0) {
      const morningMinutes = parseTimeToMinutes(
        DEFAULT_MORNING_DEADLINE,
        DEFAULT_MORNING_DEADLINE
      );
      const eveningMinutes = parseTimeToMinutes(
        DEFAULT_EVENING_DEADLINE,
        DEFAULT_EVENING_DEADLINE
      );

      if (isStartup ? nowMinutes >= morningMinutes : nowMinutes === morningMinutes) {
        await generateSubscriptionOrdersInternal("morning");
      }
      if (isStartup ? nowMinutes >= eveningMinutes : nowMinutes === eveningMinutes) {
        await generateSubscriptionOrdersInternal("evening");
      }
      return;
    }

    for (const setting of settings) {
      const morningMinutes = parseTimeToMinutes(
        setting.morningDeadline,
        DEFAULT_MORNING_DEADLINE
      );
      const eveningMinutes = parseTimeToMinutes(
        setting.eveningDeadline,
        DEFAULT_EVENING_DEADLINE
      );

      if (isStartup ? nowMinutes >= morningMinutes : nowMinutes === morningMinutes) {
        await generateSubscriptionOrdersInternal("morning", setting.city);
      }

      if (isStartup ? nowMinutes >= eveningMinutes : nowMinutes === eveningMinutes) {
        await generateSubscriptionOrdersInternal("evening", setting.city);
      }
    }
  } catch (err) {
    console.log("SUBSCRIPTION SCHEDULE CHECK ERROR:", err.message);
  }
};

export const generateTodaySubscriptionOrders = () => {
  // Catch up on startup based on each city's configured deadlines
  runScheduledSubscriptionJobs({ isStartup: true });

  // Check every minute against each city's Setting.morningDeadline & Setting.eveningDeadline
  cron.schedule("* * * * *", () => runScheduledSubscriptionJobs({ isStartup: false }));
};