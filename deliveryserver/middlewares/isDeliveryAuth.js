import jwt from "jsonwebtoken";
import { DeliveryPartner } from "../models/DeliveryPartner.js";

const PARTNER_CACHE_TTL_MS = 30_000;
const PARTNER_CACHE_MAX_SIZE = 2_000;
const partnerCache = new Map();

export const isDeliveryAuth = async (req, res, next) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];

    if (!token) {
      return res.status(401).json({ message: "No token" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const cacheKey = String(decoded.id);
    const now = Date.now();
    const cached = partnerCache.get(cacheKey);

    let partner;
    if (cached && cached.expiresAt > now) {
      partner = cached.partner;
    } else {
      partner = await DeliveryPartner.findById(decoded.id).lean();
      if (partner) {
        if (partnerCache.size >= PARTNER_CACHE_MAX_SIZE) {
          const oldestKey = partnerCache.keys().next().value;
          partnerCache.delete(oldestKey);
        }
        partnerCache.set(cacheKey, {
          partner,
          expiresAt: now + PARTNER_CACHE_TTL_MS,
        });
      }
    }

    if (!partner) {
      return res.status(401).json({ message: "Invalid partner" });
    }

    if (!partner.isActive) {
      return res.status(403).json({ message: "Account disabled" });
    }

    req.partner = partner;
    next();
  } catch (err) {
    res.status(401).json({ message: "Unauthorized" });
  }
};