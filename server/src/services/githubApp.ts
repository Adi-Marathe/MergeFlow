import { createAppAuth } from "@octokit/auth-app";
import { Octokit } from "@octokit/rest";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

async function createAppAuthClient() {
  const appId = process.env.GITHUB_APP_ID;
  const keyPath = process.env.GITHUB_PRIVATE_KEY_PATH;

  if (!appId || !keyPath) {
    throw new Error("GitHub App credentials are not configured.");
  }

  const privateKey = await readFile(resolve(process.cwd(), keyPath), "utf8");
  return createAppAuth({ appId, privateKey });
}

export async function getGitHubAppClient(): Promise<Octokit> {
  const auth = await createAppAuthClient();
  const appToken = await auth({ type: "app" });
  return new Octokit({ auth: appToken.token });
}

export async function getInstallationClient(installationId: number): Promise<Octokit> {
  const auth = await createAppAuthClient();
  const installationToken = await auth({ type: "installation", installationId });
  return new Octokit({ auth: installationToken.token });
}
