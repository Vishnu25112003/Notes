import mongoose from 'mongoose';
import { syncable } from '../lib/syncable.js';

const drawingSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    pageId: { type: mongoose.Schema.Types.ObjectId, ref: 'Page', default: null },
    sceneData: { type: Object, default: {} },
    exportUrl: { type: String, default: null },
  },
  { timestamps: true }
);

drawingSchema.index({ userId: 1, pageId: 1 });
drawingSchema.plugin(syncable);

export default mongoose.model('Drawing', drawingSchema);
