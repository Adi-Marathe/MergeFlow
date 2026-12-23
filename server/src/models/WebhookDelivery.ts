import { model, Schema } from "mongoose";

const webhookDeliverySchema = new Schema(
  {
    deliveryId: { type: String, required: true, unique: true },
    event: { type: String, required: true },
    action: { type: String, default: "" },
    status: { type: String, enum: ["queued", "processing", "completed", "failed"], default: "queued", index: true },
    installationId: { type: Number, default: null },
    repositoryId: { type: Number, default: null },
    branch: { type: String, default: "" },
    senderId: { type: Number, default: null },
    addedRepositoryIds: { type: [Number], default: [] },
    removedRepositoryIds: { type: [Number], default: [] },
    attempts: { type: Number, default: 0 },
    availableAt: { type: Date, default: Date.now, index: true },
    errorMessage: { type: String, default: "" },
    processedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

webhookDeliverySchema.index({ status: 1, availableAt: 1, createdAt: 1 });

export const WebhookDelivery = model("WebhookDelivery", webhookDeliverySchema);
