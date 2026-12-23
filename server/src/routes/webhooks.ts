import { Router } from "express";
import { receiveGitHubWebhook } from "../controllers/webhooks.js";

const router = Router();
router.post("/", receiveGitHubWebhook);

export default router;
