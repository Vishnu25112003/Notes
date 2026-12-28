import SimpleNote from '../models/SimpleNote.js';
import Section from '../models/Section.js';
import Page from '../models/Page.js';
import Drawing from '../models/Drawing.js';
import Deletion from '../models/Deletion.js';
import { deleteNote } from './notesController.js';
import { deleteSection } from './sectionsController.js';
import { deletePage, pageAndBelow } from './pagesController.js';
import { deleteDrawing } from './drawingsController.js';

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

// Deletes only what the device has seen: `edits` holds the state of each document it knew, `changes` its own edits
// whose answer it may have missed. Anything written elsewhere since, also in a page below, refuses the whole delete.
const DELETE = { notes: deleteNote, sections: deleteSection, pages: deletePage, drawings: deleteDrawing };
export async function deleteUnchanged(req, res) {
  const { kind, id, edits, changes } = req.body;
  if (!MODELS.has(kind) || !/^[0-9a-f]{24}$/.test(id) || !edits || typeof edits !== 'object' || !Array.isArray(changes)) {
    return res.status(400).json({ error: 'Invalid request' });
  }
  const userId = req.user.id;
  let pages = [];
  if (kind === 'pages') pages = await pageAndBelow(String(id), userId);
  if (kind === 'sections') pages = await Page.find({ sectionId: String(id), userId }).distinct('_id');
  const found = (await Promise.all([
    MODELS.get(kind).find({ _id: String(id), userId }).select('edits lastChange').lean(),
    Page.find({ _id: { $in: pages }, userId }).select('edits lastChange').lean(),
    Drawing.find({ pageId: { $in: pages }, userId }).select('edits lastChange').lean(),
  ])).flat();
  if (found.some(d => edits[d._id] !== (d.edits ?? 0) && !(d.lastChange && changes.includes(d.lastChange)))) {
    return res.status(409).json({ error: 'Changed on another device' });
  }
  req.params.id = String(id);
  await DELETE[kind](req, res);
}

export async function getDocs(req, res) {
  const { kind, ids } = req.body;
  const Model = MODELS.get(kind);
  if (!Model || !Array.isArray(ids) || ids.length > 100 || ids.some(id => !/^[0-9a-f]{24}$/.test(id))) {
    return res.status(400).json({ error: 'Invalid request' });
  }
  res.json(await Model.find({ _id: { $in: ids.map(String) }, userId: req.user.id }).select('-share -searchText -userId -__v').lean());
}
