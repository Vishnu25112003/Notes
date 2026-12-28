import Deletion from '../models/Deletion.js';

const WRITTEN = ['title', 'content', 'sceneData']; // what a person writes; two devices can disagree about it
const CONTENT = ['title', 'content', 'parentId', 'order', 'sceneData', 'exportUrl'];

// Gives a model a version that goes up with every change of its content, and the time of that change.
// `updatedAt` can't do this: reordering pages leaves it alone on purpose. Sharing settings don't count.
// `edits` counts only what a person wrote, and `lastChange` is the app's own name for the last edit: an app whose answer
// got lost recognises its edit by it.
export function syncable(schema) {
  schema.add({ version: Number, changedAt: Date, edits: Number, lastChange: String });
  schema.index({ userId: 1, changedAt: 1 });
  schema.pre('save', function () {
    if (this.isNew) this.version = this.edits = 1;
    else if (CONTENT.some(path => this.isModified(path))) this.$inc('version', 1);
    else return;
    if (!this.isNew && WRITTEN.some(path => this.isModified(path))) { this.$inc('edits', 1); this.lastChange = null; }
    this.changedAt = new Date();
  });
  schema.pre(['findOneAndUpdate', 'updateOne', 'updateMany'], function () {
    this.setUpdate(changed(this.getUpdate()));
  });
}

// bulkWrite skips the hooks above, so its updates go through this by hand
export function changed(update) {
  const { $set, $inc, ...rest } = update;
  const set = { ...rest, ...$set, changedAt: new Date() };
  const written = WRITTEN.some(path => path in set);
  if (written) set.lastChange ??= null;
  return { $set: set, $inc: { ...$inc, version: 1, ...(written && { edits: 1 }) } };
}

// Stores an edit. The apps say which state of the document it was made on (`baseEdits`): if someone else wrote in it
// since, nothing is stored and they get that newer document with a 409. The website doesn't say, so there the last one wins.
export async function storeEdit(Model, req, res, update) {
  const { baseEdits, change } = req.body;
  const mine = { _id: req.params.id, userId: req.user.id };
  const checked = Number.isInteger(baseEdits);
  if (typeof change === 'string' && change.length <= 40) update.lastChange = change;
  const doc = await Model.findOneAndUpdate(checked ? { ...mine, edits: baseEdits || { $in: [0, null] } } : mine, update, { new: true });
  if (doc) return res.json(doc);
  const current = checked && await Model.findOne(mine).select('-share -searchText -userId -__v').lean();
  if (current) return res.status(409).json({ error: 'Changed on another device', current });
  res.status(404).json({ error: 'Not found' });
}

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
