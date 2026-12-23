import { Router } from "express";
import {
  beginGitHubInstallation,
  finishGitHubInstallation,
  finishGitHubLogin,
  getCurrentUser,
  logout,
  manageGitHubInstallation,
  requireSession,
  startGitHubLogin,
} from "../controllers/auth.js";

const router = Router();

router.get("/github", startGitHubLogin);
router.get("/github/callback", finishGitHubLogin);
router.get("/me", requireSession, getCurrentUser);
router.post("/logout", logout);
router.get("/install", requireSession, beginGitHubInstallation);
router.get("/install/manage", requireSession, manageGitHubInstallation);
router.get("/install/callback", requireSession, finishGitHubInstallation);

export default router;
