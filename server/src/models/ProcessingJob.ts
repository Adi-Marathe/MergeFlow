import { model, Schema, Types } from "mongoose";

const processingJobSchema = new Schema(
  {
    repositoryId: { type: Types.ObjectId, ref: "Repository", required: true, index: true },
    userId: { type: Types.ObjectId, ref: "User", required: true, index: true },
    type: { type: String, enum: ["graph", "pull_requests"], required: true, default: "graph" },
    status: { type: String, enum: ["queued", "running", "completed", "failed"], required: true, default: "queued", index: true },
    stage: { type: String, default: "Queued" },
    filesDiscovered: { type: Number, default: 0 },
    relationshipsFound: { type: Number, default: 0 },
    errorMessage: { type: String, default: "" },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export const ProcessingJob = model("ProcessingJob", processingJobSchema);
