import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { getDatabaseStatus } from "./config/database.js";
import authRoutes from "./routes/auth.js";
import repositoryRoutes from "./routes/repositories.js";
import webhookRoutes from "./routes/webhooks.js";

const app = express();

app.use("/api", (_request, response, next) => {
  response.setHeader("Cache-Control", "private, no-store, no-cache, max-age=0, must-revalidate");
  response.setHeader("Pragma", "no-cache");
  next();
});

app.use(
  cors({
    origin: process.env.CLIENT_URL ?? "http://127.0.0.1:5173",
    credentials: true,
  }),
);
app.use("/api/webhooks/github", express.raw({ type: "application/json", limit: "25mb" }), webhookRoutes);
app.use(express.json());
app.use(cookieParser());
app.use("/api/auth", authRoutes);
app.use("/api/repositories", repositoryRoutes);

app.get("/health", (_request, response) => {
  const database = getDatabaseStatus();
  const ready = database === "connected";

  response.status(ready ? 200 : 503).json({
    status: ready ? "ok" : "not_ready",
    database,
  });
});

app.use((_request, response) => {
  response.status(404).json({ error: "Route not found." });
});

app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
  console.error("Unhandled request error.");
  response.status(500).json({ error: "The request could not be completed." });
});

export default app;
