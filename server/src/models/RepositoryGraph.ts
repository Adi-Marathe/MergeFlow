import { model, Schema, Types } from "mongoose";

const graphNodeSchema = new Schema(
  {
    path: { type: String, required: true },
    group: { type: String, required: true },
    importCount: { type: Number, required: true },
    dependentCount: { type: Number, required: true },
    pageRank: { type: Number, required: true },
  },
  { _id: false },
);

const graphEdgeSchema = new Schema(
  {
    source: { type: String, required: true },
    target: { type: String, required: true },
  },
  { _id: false },
);

const repositoryGraphSchema = new Schema(
  {
    repositoryId: { type: Types.ObjectId, ref: "Repository", required: true, unique: true, index: true },
    schemaVersion: { type: Number, required: true, default: 1 },
    status: { type: String, enum: ["queued", "building", "ready", "partial", "failed"], required: true, default: "queued" },
    nodes: { type: [graphNodeSchema], default: [] },
    edges: { type: [graphEdgeSchema], default: [] },
    fileCount: { type: Number, default: 0 },
    edgeCount: { type: Number, default: 0 },
    warningCount: { type: Number, default: 0 },
    errorMessage: { type: String, default: "" },
    generatedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export const RepositoryGraph = model("RepositoryGraph", repositoryGraphSchema);
