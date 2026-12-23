import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { WebhookDelivery } from "../models/WebhookDelivery.js";

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {};
}

function positiveId(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function repositoryIds(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => positiveId(record(item).id)).filter((id): id is number => id !== null))];
}

export async function receiveGitHubWebhook(request: Request, response: Response): Promise<void> {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  const deliveryId = request.get("x-github-delivery");
  const event = request.get("x-github-event");
  const signature = request.get("x-hub-signature-256");
  const rawBody = request.body;

  if (!secret) {
    response.status(503).json({ error: "GitHub webhooks are not configured." });
    return;
  }
  if (!deliveryId || deliveryId.length > 128 || !event || !Buffer.isBuffer(rawBody) || !signature) {
    response.status(400).json({ error: "The GitHub webhook request is incomplete." });
    return;
  }

  const expected = `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
  const expectedBytes = Buffer.from(expected);
  const signatureBytes = Buffer.from(signature);
  if (expectedBytes.length !== signatureBytes.length || !timingSafeEqual(expectedBytes, signatureBytes)) {
    response.status(401).json({ error: "The GitHub webhook signature is invalid." });
    return;
  }

  let payload: JsonRecord;
  try {
    payload = record(JSON.parse(rawBody.toString("utf8")) as unknown);
  } catch {
    response.status(400).json({ error: "The GitHub webhook payload is invalid." });
    return;
  }

  const supportedEvents = new Set([
    "push",
    "pull_request",
    "pull_request_review",
    "installation",
    "installation_repositories",
    "github_app_authorization",
  ]);
  if (!supportedEvents.has(event)) {
    response.status(202).json({ accepted: true, ignored: true });
    return;
  }

  const installation = record(payload.installation);
  const repository = record(payload.repository);
  const added = record(payload.repositories_added);
  const removed = record(payload.repositories_removed);
  const sender = record(payload.sender);
  const addedRepositoryIds = repositoryIds(payload.repositories_added ?? added.repositories);
  const removedRepositoryIds = repositoryIds(payload.repositories_removed ?? removed.repositories);
  const action = typeof payload.action === "string" ? payload.action : "";

  try {
    await WebhookDelivery.create({
      deliveryId,
      event,
      action,
      installationId: positiveId(installation.id),
      repositoryId: positiveId(repository.id),
      branch: typeof payload.ref === "string" ? payload.ref : "",
      senderId: positiveId(sender.id),
      addedRepositoryIds,
      removedRepositoryIds,
    });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === 11000) {
      response.status(202).json({ accepted: true, duplicate: true });
      return;
    }
    throw error;
  }

  response.status(202).json({ accepted: true });
}
