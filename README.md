# MergeFlow

MergeFlow is a read-only GitHub App prototype for selecting repositories, building a source import graph, and ordering open pull requests with deterministic scoring.

The frontend lives in `client/`; the Express and MongoDB backend lives in `server/`.

## Local setup

1. Keep the existing `server/.env` in place. It is configured for local MongoDB at `127.0.0.1:27017/mergeflow`. If MongoDB is not running, start it in a separate PowerShell terminal:

   ```powershell
   & 'C:\Program Files\MongoDB\Server\8.0\bin\mongod.exe' --dbpath E:\Projects\MergeFlow\server\data\db --bind_ip 127.0.0.1 --port 27017
   ```

   Use `server/.env.example` as a reference if another variable is missing; do not replace the configured private key or GitHub credentials.
2. Configure the GitHub App with the callback URL `http://127.0.0.1:3000/api/auth/github/callback` and setup URL `http://127.0.0.1:3000/api/auth/install/callback`. Grant read access to repository metadata, contents, and pull requests.
3. In one terminal, run the backend:

   ```powershell
   cd E:\Projects\MergeFlow\server
   npm install
   npm run dev
   ```

4. In another terminal, run the frontend:

   ```powershell
   cd E:\Projects\MergeFlow\client
   npm install
   npm run dev
   ```

5. Open `http://localhost:5173`. GitHub redirects back to `/choose-repos` after sign-in.

The local worker uses MongoDB-backed jobs and does not need Redis. Initial graph generation also fetches open pull requests, so local setup works before a webhook tunnel is available. To receive later GitHub updates, set `GITHUB_WEBHOOK_SECRET` and point the GitHub App webhook at `https://<public-host>/api/webhooks/github`; subscribe to `push`, `pull_request`, `pull_request_review`, `installation`, `installation_repositories`, and `github_app_authorization` events.

## Graph and ranking behavior

Graph generation reads the default branch through the GitHub App installation token, parses relative JavaScript and TypeScript imports with local deterministic rules, and stores file paths and import relationships. It does not use Graphify or an LLM. The dashboard uses the existing `react-force-graph-2d` dependency to render the stored graph. Source file contents are not persisted.

Priority scores, groups, affected-file walks, and overlap signals are calculated by backend code. MergeFlow does not merge, approve, close, or comment on pull requests.

## Build

```powershell
cd E:\Projects\MergeFlow\client
npm run build

cd E:\Projects\MergeFlow\server
npm run build
```
