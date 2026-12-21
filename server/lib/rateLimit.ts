import {
  Request,
  Response,
  NextFunction,
  RequestHandler,
} from "express";
import { sendLimitInfo } from "./limitInfo.js";


type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();
const WINDOW_MS = 10_000; 
const MAX_REQ = 20;

export function softRateLimit(feature: string): RequestHandler {
  return (req: Request & { userId?: string; user?: any }, res: Response, next: NextFunction) => {
    const ip =
      req.ip || req.socket.remoteAddress || (req.headers["x-forwarded-for"] as string) || "unknown";
    const uid = req.userId || req.user?.id || "anon";

    const key = `${feature}:${ip}:${uid}`;
    const now = Date.now();

    let bucket = buckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      bucket = { count: 1, resetAt: now + WINDOW_MS };
      buckets.set(key, bucket);
      return next();
    }

    bucket.count++;

    if (bucket.count <= MAX_REQ) {
      return next();
    }

    const remaining = Math.max(0, MAX_REQ - bucket.count);

    return sendLimitInfo(res, {
      capability: feature,
      window: `${Math.round(WINDOW_MS / 1000)}s`,
      allowed: MAX_REQ,
      remaining,
    });
  };
}
