import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { Octokit } from "@octokit/rest";
import jwt from "jsonwebtoken";
import { Installation } from "../models/Installation.js";
import { Repository } from "../models/Repository.js";
import { User } from "../models/User.js";
import { getGitHubAppClient } from "../services/githubApp.js";
import { requireSession, SESSION_COOKIE, sessionCookieOptions, signSession } from "../middleware/session.js";

const STATE_COOKIE = "mergeflow_oauth_state";
const VERIFIER_COOKIE = "mergeflow_pkce_verifier";
const INSTALL_STATE_COOKIE = "mergeflow_install_state";
const transientCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: 10 * 60 * 1000,
});

function clientUrl(path: string): string {
  const base = process.env.CLIENT_URL ?? "http://127.0.0.1:5173";
  return new URL(path, base.endsWith("/") ? base : `${base}/`).toString();
}

function callbackUrl(): string {
  const base = process.env.SERVER_URL ?? "http://127.0.0.1:3000";
  return new URL("/api/auth/github/callback", `${base.replace(/\/$/, "")}/`).toString();
}

function matchesState(expected: unknown, actual: unknown): boolean {
  if (typeof expected !== "string" || typeof actual !== "string") return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(actual);
  return left.length === right.length && timingSafeEqual(left, right);
}

function installationAccount(account: { login?: string; slug?: string; type?: string } | null | undefined) {
  return {
    accountLogin: account?.login ?? account?.slug ?? "unknown",
    accountType: account?.type ?? (account?.slug ? "Organization" : "Unknown"),
  };
}

export function startGitHubLogin(_request: Request, response: Response): void {
  const clientId = process.env.GITHUB_CLIENT_ID;
  if (!clientId) {
    response.status(503).json({ error: "GitHub sign-in is not configured." });
    return;
  }

  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  response.cookie(STATE_COOKIE, state, transientCookieOptions());
  response.cookie(VERIFIER_COOKIE, verifier, transientCookieOptions());

  const authorizeUrl = new URL("https://github.com/login/oauth/authorize");
  authorizeUrl.searchParams.set("client_id", clientId);
  authorizeUrl.searchParams.set("redirect_uri", callbackUrl());
  authorizeUrl.searchParams.set("state", state);
  authorizeUrl.searchParams.set("code_challenge", challenge);
  authorizeUrl.searchParams.set("code_challenge_method", "S256");
  response.redirect(authorizeUrl.toString());
}

export async function finishGitHubLogin(request: Request, response: Response): Promise<void> {
  const expectedState = request.cookies?.[STATE_COOKIE];
  const verifier = request.cookies?.[VERIFIER_COOKIE];
  response.clearCookie(STATE_COOKIE, { path: "/" });
  response.clearCookie(VERIFIER_COOKIE, { path: "/" });

  if (!matchesState(expectedState, request.query.state)) {
    response.redirect(clientUrl("/sign-in?error=state"));
    return;
  }

  const code = request.query.code;
  if (typeof code !== "string" || typeof verifier !== "string") {
    response.redirect(clientUrl("/sign-in?error=cancelled"));
    return;
  }

  const clientId = process.env.GITHUB_CLIENT_ID;
  const clientSecret = process.env.GITHUB_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    response.redirect(clientUrl("/sign-in?error=configuration"));
    return;
  }

  const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: callbackUrl(), code_verifier: verifier }),
  });
  if (!tokenResponse.ok) {
    response.redirect(clientUrl("/sign-in?error=github"));
    return;
  }
  const tokenPayload = (await tokenResponse.json()) as { access_token?: string; error?: string };
  if (!tokenPayload.access_token || tokenPayload.error) {
    response.redirect(clientUrl("/sign-in?error=github"));
    return;
  }

  const userOctokit = new Octokit({ auth: tokenPayload.access_token });
  const [{ data: profile }, installations] = await Promise.all([
    userOctokit.users.getAuthenticated(),
    userOctokit.paginate("GET /user/installations", { per_page: 100 }),
  ]);

  const user = await User.findOneAndUpdate(
    { githubId: profile.id },
    { $set: { login: profile.login, name: profile.name ?? "", avatarUrl: profile.avatar_url } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  if (installations.length > 0) {
    await Installation.bulkWrite(
      installations.map((installation) => ({
        updateOne: {
          filter: { installationId: installation.id },
          update: {
            $set: {
              ...installationAccount(installation.account),
              repositorySelection: installation.repository_selection,
              suspendedAt: installation.suspended_at ? new Date(installation.suspended_at) : null,
            },
            $addToSet: { userIds: user._id },
          },
          upsert: true,
        },
      })),
    );
  }

  response.cookie(SESSION_COOKIE, signSession(user.id, user.sessionVersion), sessionCookieOptions());
  response.redirect(clientUrl(installations.length ? "/choose-repos" : "/choose-repos?installation=required"));
}

export async function getCurrentUser(request: Request, response: Response): Promise<void> {
  const user = await User.findById(request.userId).select("githubId login name avatarUrl").lean();
  if (!user) {
    response.clearCookie(SESSION_COOKIE, { path: "/" });
    response.status(401).json({ error: "Account not found. Sign in again." });
    return;
  }

  const installations = await Installation.find({ userIds: user._id, suspendedAt: null })
    .select("installationId accountLogin accountType repositorySelection")
    .lean();
  response.json({ user, installations });
}

export async function logout(request: Request, response: Response): Promise<void> {
  const token = request.cookies?.[SESSION_COOKIE];
  if (typeof token === "string") {
    try {
      const payload = jwt.verify(token, process.env.JWT_SECRET ?? "", { issuer: "mergeflow" });
      if (typeof payload !== "string" && payload.sub) {
        await User.updateOne({ _id: payload.sub }, { $inc: { sessionVersion: 1 } });
      }
    } catch {
      // Clearing the cookie still makes logout idempotent for an expired or invalid token.
    }
  }
  response.clearCookie(SESSION_COOKIE, { path: "/" });
  response.status(204).end();
}

export async function manageGitHubInstallation(request: Request, response: Response): Promise<void> {
  const user = await User.findById(request.userId).select("selectedRepositories").lean();
  if (!user) {
    response.status(401).json({ error: "Account not found. Sign in again." });
    return;
  }

  const selectedRepository = user.selectedRepositories.length
    ? await Repository.findOne({ _id: { $in: user.selectedRepositories } }).select("installationId").lean()
    : null;
  const installation = selectedRepository
    ? await Installation.findOne({ installationId: selectedRepository.installationId, userIds: user._id, suspendedAt: null }).lean()
    : await Installation.findOne({ userIds: user._id, suspendedAt: null }).sort({ createdAt: 1 }).lean();

  if (!installation) {
    response.redirect("/api/auth/install");
    return;
  }

  const installPath = installation.accountType.toLowerCase() === "organization"
    ? `/organizations/${encodeURIComponent(installation.accountLogin)}/settings/installations/${installation.installationId}`
    : `/settings/installations/${installation.installationId}`;
  response.redirect(new URL(installPath, "https://github.com").toString());
}

export async function beginGitHubInstallation(_request: Request, response: Response): Promise<void> {
  const state = randomBytes(32).toString("base64url");
  response.cookie(INSTALL_STATE_COOKIE, state, transientCookieOptions());

  const appClient = await getGitHubAppClient();
  const { data } = await appClient.apps.getAuthenticated();
  if (!data?.slug) {
    response.clearCookie(INSTALL_STATE_COOKIE, { path: "/" });
    response.status(503).json({ error: "GitHub App installation is not available." });
    return;
  }
  const installUrl = new URL(`https://github.com/apps/${data.slug}/installations/new`);
  installUrl.searchParams.set("state", state);
  response.redirect(installUrl.toString());
}

export async function finishGitHubInstallation(request: Request, response: Response): Promise<void> {
  const expectedState = request.cookies?.[INSTALL_STATE_COOKIE];
  response.clearCookie(INSTALL_STATE_COOKIE, { path: "/" });
  const installationId = Number(request.query.installation_id);

  if (!matchesState(expectedState, request.query.state) || !request.userId || !Number.isSafeInteger(installationId) || installationId <= 0) {
    response.redirect(clientUrl("/choose-repos?installation=failed"));
    return;
  }

  const appClient = await getGitHubAppClient();
  const { data } = await appClient.apps.getInstallation({ installation_id: installationId });
  if (!data) {
    response.redirect(clientUrl("/choose-repos?installation=failed"));
    return;
  }
  const account = installationAccount(data.account);
  await Installation.findOneAndUpdate(
    { installationId: data.id },
    {
      $set: {
        ...account,
        repositorySelection: data.repository_selection,
        suspendedAt: data.suspended_at ? new Date(data.suspended_at) : null,
      },
      $addToSet: { userIds: request.userId },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  response.redirect(clientUrl("/choose-repos"));
}

export { requireSession };
