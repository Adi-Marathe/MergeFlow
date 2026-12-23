import "dotenv/config";
import app from "./app.js";
import { connectDatabase } from "./config/database.js";
import { startGraphWorker } from "./workers/graphWorker.js";

const port = Number(process.env.PORT ?? 3000);

void connectDatabase().then(startGraphWorker).catch(() => {
  console.error("MongoDB connection failed; check MONGODB_URI and database network access.");
});

app.listen(port, "0.0.0.0", () => {
  console.log(`MergeFlow API listening at http://127.0.0.1:${port}`);
});
