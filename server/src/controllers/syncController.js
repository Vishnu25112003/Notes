import SimpleNote from '../models/SimpleNote.js';
import Section from '../models/Section.js';
import Page from '../models/Page.js';
import Drawing from '../models/Drawing.js';
import Deletion from '../models/Deletion.js';

const MODELS = new Map([['notes', SimpleNote], ['sections', Section], ['pages', Page], ['drawings', Drawing]]);

// A change gets its time just before it is stored. Looking a little further back finds one that was still on its way;
// the device skips what it already has by its version.
const OVERLAP_MS = 10_000;

// Which documents changed or went since `since` (0: all of them), without their content
export async function listChanges(req, res) {
  const since = Number(req.query.since) || 0;
  const cursor = Date.now() - OVERLAP_MS;
  const userId = req.user.id;
  const after = field => (since ? { [field]: { $gte: new Date(since) } } : {});
  const deleted = Object.fromEntries([...MODELS.keys()].map(kind => [kind, []]));
  const [gone, ...lists] = await Promise.all([
    Deletion.find({ userId, ...after('at') }).select('kind docId').lean(),
    ...[...MODELS.values()].map(Model => Model.find({ userId, ...after('changedAt') }).select('version').lean()),
  ]);
  for (const d of gone) deleted[d.kind].push(d.docId);
  const changed = Object.fromEntries([...MODELS.keys()].map((kind, i) => [kind, lists[i].map(d => [d._id, d.version ?? 0])]));
  res.json({ cursor, changed, deleted });
}

export async function getDocs(req, res) {
  const { kind, ids } = req.body;
  const Model = MODELS.get(kind);
  if (!Model || !Array.isArray(ids) || ids.length > 100 || ids.some(id => !/^[0-9a-f]{24}$/.test(id))) {
    return res.status(400).json({ error: 'Invalid request' });
  }
  res.json(await Model.find({ _id: { $in: ids.map(String) }, userId: req.user.id }).select('-share -searchText -userId -__v').lean());
}
