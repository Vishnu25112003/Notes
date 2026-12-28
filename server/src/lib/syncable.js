import Deletion from '../models/Deletion.js';

const CONTENT = ['title', 'content', 'parentId', 'order', 'sceneData', 'exportUrl'];

// Gives a model a version that goes up with every change of its content, and the time of that change.
// `updatedAt` can't do this: reordering pages leaves it alone on purpose. Sharing settings don't count.
export function syncable(schema) {
  schema.add({ version: Number, changedAt: Date });
  schema.index({ userId: 1, changedAt: 1 });
  schema.pre('save', function () {
    if (this.isNew) this.version = 1;
    else if (CONTENT.some(path => this.isModified(path))) this.$inc('version', 1);
    else return;
    this.changedAt = new Date();
  });
  schema.pre(['findOneAndUpdate', 'updateOne', 'updateMany'], function () {
    this.setUpdate(changed(this.getUpdate()));
  });
}

// bulkWrite skips the hooks above, so its updates go through this by hand
export const changed = update => ({
  ...update,
  $set: { ...update.$set, changedAt: new Date() },
  $inc: { ...update.$inc, version: 1 },
});

// Called before the documents go: if the server stops in between, repeating the delete finishes it
export async function rememberDeleted(userId, kind, ids) {
  if (!ids.length) return;
  await Deletion.bulkWrite(ids.map(docId => ({
    updateOne: { filter: { userId, docId }, update: { $set: { kind, at: new Date() } }, upsert: true },
  })));
}

const refuse = (status, message) => Object.assign(new Error(message), { status });

// The apps choose the ID themselves, so sending the same new note twice makes one note
export async function createOnce(Model, _id, data) {
  if (_id === undefined) return Model.create(data);
  if (typeof _id !== 'string' || !/^[0-9a-f]{24}$/.test(_id)) throw refuse(400, 'Invalid _id');
  if (await Deletion.exists({ userId: data.userId, docId: _id })) throw refuse(410, 'Already deleted');
  try {
    return await Model.create({ _id, ...data });
  } catch (err) {
    if (err.code !== 11000) throw err;
    const existing = await Model.findOne({ _id, userId: data.userId });
    if (!existing) throw refuse(409, 'This _id is taken');
    return existing;
  }
}
