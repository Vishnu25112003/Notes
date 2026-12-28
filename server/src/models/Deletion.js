import mongoose from 'mongoose';

// What was deleted, so a device that was offline removes it too
const deletionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  kind: { type: String, enum: ['notes', 'sections', 'pages', 'drawings'], required: true },
  docId: { type: mongoose.Schema.Types.ObjectId, required: true },
  at: { type: Date, required: true },
});

deletionSchema.index({ userId: 1, docId: 1 }, { unique: true });
deletionSchema.index({ userId: 1, at: 1 });

export default mongoose.model('Deletion', deletionSchema);
