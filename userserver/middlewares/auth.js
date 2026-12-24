import { catchAsyncError } from "./catchAsyncError.js";
import ErrorHandler from "./error.js";
import jwt from "jsonwebtoken";
import { User } from "../models/userModel.js";

const AUTH_CACHE_TTL_MS = 30_000;
const AUTH_CACHE_MAX_SIZE = 5_000;
const userCache = new Map();

export const isAuthenticated = catchAsyncError(async (req, res, next) => {
  let { token } = req.cookies;

  if (!token && req.headers.authorization && req.headers.authorization.startsWith("Bearer")) {
    token = req.headers.authorization.split(" ")[1];
  }

  if (!token) {
    return next(new ErrorHandler("User is not authenticated.", 400));
  }
  const decoded = jwt.verify(token, process.env.JWT_SECRET_KEY);
  const cacheKey = String(decoded.id);
  const now = Date.now();
  const cached = userCache.get(cacheKey);

  if (cached && cached.expiresAt > now) {
    req.user = cached.user;
    return next();
  }

  const user = await User.findById(decoded.id).populate("city").lean();
  if (!user) {
    return next(new ErrorHandler("User not found.", 401));
  }

  if (userCache.size >= AUTH_CACHE_MAX_SIZE) {
    const oldestKey = userCache.keys().next().value;
    userCache.delete(oldestKey);
  }
  userCache.set(cacheKey, { user, expiresAt: now + AUTH_CACHE_TTL_MS });

  req.user = user;

  next();
});
