import cron from "node-cron";
import { Subscription } from "../models/Subscriptions.js";
import { Order } from "../models/Order.js";
import { Product } from "../models/Product.js";
import { Setting } from "../models/Setting.js";

const DEFAULT_MORNING_DEADLINE = "00:00";
const DEFAULT_EVENING_DEADLINE = "14:00";
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

const getISTContext = () => {
  const istNow = new Date(Date.now() + IST_OFFSET_MS);
  const dayMap = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  const istMidnightUtcMs =
    Date.UTC(
      istNow.getUTCFullYear(),
      istNow.getUTCMonth(),
      istNow.getUTCDate(),
      0,
      0,
      0,
      0
    ) - IST_OFFSET_MS;

  return {
    hours: istNow.getUTCHours(),
    minutes: istNow.getUTCMinutes(),
    nowMinutes: istNow.getUTCHours() * 60 + istNow.getUTCMinutes(),
    todayDay: dayMap[istNow.getUTCDay()],
    todayDate: istNow.getUTCDate(),
    startOfDay: new Date(istMidnightUtcMs),
    endOfDay: new Date(istMidnightUtcMs + 24 * 60 * 60 * 1000 - 1),
  };
};

const parseTimeToMinutes = (timeStr, fallback) => {
  const raw =
    typeof timeStr === "string" && timeStr.trim() ? timeStr.trim() : fallback;
  const match = raw.match(/^(\d{1,2}):(\d{2})(?:\s*(am|pm))?$/i);

  if (match) {
    let hours = Number(match[1]);
    const minutes = Number(match[2]);
    const meridiem = match[3]?.toLowerCase();

    if (meridiem) {
      if (hours >= 1 && hours <= 12 && minutes >= 0 && minutes <= 59) {
        if (meridiem === "pm" && hours !== 12) hours += 12;
        if (meridiem === "am" && hours === 12) hours = 0;
        return hours * 60 + minutes;
      }
    } else if (hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59) {
      return hours * 60 + minutes;
    }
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
    const { hours, todayDay, todayDate, startOfDay, endOfDay } = getISTContext();
    const slot = targetDeliveryTime || (hours < 12 ? "morning" : "evening");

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

const runScheduledSubscriptionJobs = async () => {
  try {
    const { nowMinutes } = getISTContext();

    const settings = await Setting.find({}).lean();

    if (!settings || settings.length === 0) {
      const morningMinutes = parseTimeToMinutes(
        DEFAULT_MORNING_DEADLINE,
        DEFAULT_MORNING_DEADLINE
      );
      const eveningMinutes = parseTimeToMinutes(
        DEFAULT_EVENING_DEADLINE,
        DEFAULT_EVENING_DEADLINE
      );

      if (nowMinutes >= morningMinutes) {
        await generateSubscriptionOrdersInternal("morning");
      }
      if (nowMinutes >= eveningMinutes) {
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

      if (nowMinutes >= morningMinutes) {
        await generateSubscriptionOrdersInternal("morning", setting.city);
      }

      if (nowMinutes >= eveningMinutes) {
        await generateSubscriptionOrdersInternal("evening", setting.city);
      }
    }
  } catch (err) {
    console.log("SUBSCRIPTION SCHEDULE CHECK ERROR:", err.message);
  }
};

export const generateTodaySubscriptionOrders = () => {
  // Catch up on startup based on each city's configured deadlines
  runScheduledSubscriptionJobs();

  // Check every minute against each city's Setting.morningDeadline & Setting.eveningDeadline
  cron.schedule("* * * * *", () => runScheduledSubscriptionJobs());
};