import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { User } from "../models/User.js";

export const SESSION_COOKIE = "mergeflow_session";

declare global {
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}

function jwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("JWT_SECRET must be configured with at least 32 characters.");
  }
  return secret;
}

export function signSession(userId: string, sessionVersion: number): string {
  return jwt.sign({ version: sessionVersion }, jwtSecret(), { subject: userId, issuer: "mergeflow", expiresIn: "7d" });
}

export async function requireSession(request: Request, response: Response, next: NextFunction): Promise<void> {
  const token = request.cookies?.[SESSION_COOKIE];
  if (!token) {
    response.status(401).json({ error: "Sign in to continue." });
    return;
  }

  try {
    const payload = jwt.verify(token, jwtSecret(), { issuer: "mergeflow" });
    if (typeof payload === "string" || !payload.sub) {
      response.status(401).json({ error: "Your session is invalid. Sign in again." });
      return;
    }
    const user = await User.findById(payload.sub).select("sessionVersion").lean();
    if (!user || payload.version !== user.sessionVersion) {
      response.clearCookie(SESSION_COOKIE, { path: "/" });
      response.status(401).json({ error: "Your session expired. Sign in again." });
      return;
    }
    request.userId = payload.sub;
    next();
  } catch {
    response.clearCookie(SESSION_COOKIE, { path: "/" });
    response.status(401).json({ error: "Your session expired. Sign in again." });
  }
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  };
}
