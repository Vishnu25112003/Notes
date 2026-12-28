import Page from '../models/Page.js';
import Section from '../models/Section.js';
import Drawing from '../models/Drawing.js';
import { flattenTipTap } from '../lib/flattenTipTap.js';
import { changed, createOnce, rememberDeleted } from '../lib/syncable.js';

export async function getPageTree(req, res) {
  const pages = await Page.find({ sectionId: req.params.id, userId: req.user.id }).sort({ order: 1 }).select('-content -searchText');
  res.json(pages);
}

export async function createPage(req, res) {
  const { _id, sectionId, parentId, title } = req.body;
  const section = await Section.findOne({ _id: sectionId, userId: req.user.id }).select('_id');
  if (!section) return res.status(404).json({ error: 'Section not found' });
  // The parent may have been deleted meanwhile on another device; a page under it could never be reached
  if (parentId && !await Page.exists({ _id: parentId, sectionId, userId: req.user.id })) return res.status(404).json({ error: 'Parent page not found' });

  const siblingsCount = await Page.countDocuments({ sectionId, parentId: parentId || null, userId: req.user.id });
  const page = await createOnce(Page, _id, {
    userId: req.user.id,
    sectionId,
    parentId: parentId || null,
    title: title || 'Untitled Page',
    order: siblingsCount,
  });
  res.status(201).json(page);
}

export async function getPage(req, res) {
  const page = await Page.findOne({ _id: req.params.id, userId: req.user.id });
  if (!page) return res.status(404).json({ error: 'Not found' });
  res.json(page);
}

export async function updatePage(req, res) {
  const { title, content } = req.body;
  const update = {};
  if (title !== undefined) update.title = title;
  if (content !== undefined) {
    update.content = content;
    update.searchText = flattenTipTap(content);
  }
  const page = await Page.findOneAndUpdate(
    { _id: req.params.id, userId: req.user.id },
    update,
    { new: true }
  );
  if (!page) return res.status(404).json({ error: 'Not found' });
  res.json(page);
}

export async function deletePages(ids, userId) {
  const drawings = await Drawing.find({ pageId: { $in: ids }, userId }).select('_id');
  await rememberDeleted(userId, 'pages', ids);
  await rememberDeleted(userId, 'drawings', drawings.map(d => d._id));
  await Drawing.deleteMany({ pageId: { $in: ids }, userId });
  await Page.deleteMany({ _id: { $in: ids }, userId });
}

export async function deletePage(req, res) {
  const ids = [req.params.id];
  for (let level = ids; level.length;) {
    level = (await Page.find({ parentId: { $in: level }, userId: req.user.id }).select('_id')).map(p => p._id);
    ids.push(...level);
  }
  await deletePages(ids, req.user.id);
  res.json({ ok: true });
}

export async function movePage(req, res) {
  const { parentId, order } = req.body;
  const page = await Page.findOneAndUpdate(
    { _id: req.params.id, userId: req.user.id },
    { parentId: parentId ?? null, order: order ?? 0 },
    { new: true }
  );
  if (!page) return res.status(404).json({ error: 'Not found' });
  res.json(page);
}

// Rewrites the order of every page under one parent. `orderedIds` is the new
// top-to-bottom order; siblings it doesn't mention keep their place after it.
export async function reorderPages(req, res) {
  const { parentId, orderedIds } = req.body;
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
    return res.status(400).json({ error: 'orderedIds must be a non-empty array' });
  }
  const ids = orderedIds.map(String);
  const siblings = await Page.find({
    sectionId: req.params.id,
    userId: req.user.id,
    parentId: parentId || null,
  }).select('_id').sort({ order: 1 });
  const siblingIds = siblings.map(s => String(s._id));
  const known = new Set(siblingIds);

  if (new Set(ids).size !== ids.length || ids.some(id => !known.has(id))) {
    return res.status(400).json({ error: 'orderedIds must be pages under the same parent' });
  }

  const listed = new Set(ids);
  const finalOrder = [...ids, ...siblingIds.filter(id => !listed.has(id))];
  await Page.bulkWrite(finalOrder.map((id, index) => ({
    updateOne: {
      filter: { _id: id, userId: req.user.id },
      update: changed({ $set: { order: index } }),
      timestamps: false,
    },
  })));
  res.json({ ok: true });
}
