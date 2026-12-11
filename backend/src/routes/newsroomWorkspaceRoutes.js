const express = require('express');
const mongoose = require('mongoose');
const Workspace = require('../models/NewsroomWorkspace');
const User = require('../models/User');
const Article = require('../models/Article');
const { protect, can } = require('../middleware/auth');
const { PERMISSIONS } = require('../config/permissions');
const { successResponse, errorResponse } = require('../utils/apiResponse');
const { cleanText, plainText } = require('../utils/textFields');
const auditLog = require('../services/auditLogService');

const router = express.Router();
router.use(protect);

const STATES = ['idea', 'planned', 'in_progress', 'needs_review', 'approved', 'scheduled', 'published', 'completed', 'blocked', 'archived'];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const MANAGE_KINDS = {
  calendar: [PERMISSIONS.review, PERMISSIONS.publish],
  source_note: [PERMISSIONS.review, PERMISSIONS.correct],
  correction: [PERMISSIONS.correct],
  breaking_coverage: [PERMISSIONS.publish, PERMISSIONS.correct],
  live_update: [PERMISSIONS.manageBroadcast, PERMISSIONS.publish],
  investigation: [PERMISSIONS.review, PERMISSIONS.correct],
  media_asset: [PERMISSIONS.manageBroadcast, PERMISSIONS.publish],
  podcast_episode: [PERMISSIONS.manageBroadcast, PERMISSIONS.publish],
  social_post: [PERMISSIONS.moderateMessages, PERMISSIONS.sendPushAlerts],
  newsletter_campaign: [PERMISSIONS.managePlatform, PERMISSIONS.moderateMessages],
  newsroom_message: [PERMISSIONS.moderateMessages],
  reader_alert: [PERMISSIONS.sendPushAlerts, PERMISSIONS.publish],
};
const hasAny = (user, permissions) => permissions.some((permission) => can(user, permission));
const cleanKind = (value) => String(value || '').toLowerCase();
const asDate = (value) => value ? new Date(value) : null;

function allowedForKind(user, kind) {
  return Boolean(MANAGE_KINDS[kind] && hasAny(user, MANAGE_KINDS[kind]));
}
function event(action, user, from = '', to = '', note = '') {
  return { action, by: user._id, from, to, note: cleanText(note, { maxLength: 500 }), at: new Date() };
}
function safeUrl(value) {
  const raw = plainText(value, { maxLength: 2048 });
  if (!raw) return '';
  try {
    const url = new URL(raw);
    return ['https:', 'http:'].includes(url.protocol) ? url.toString() : '';
  } catch { return ''; }
}

router.get('/summary', async (req, res, next) => {
  try {
    if (!can(req.user, PERMISSIONS.viewNewsroomDesk) && !can(req.user, PERMISSIONS.review)) {
      return errorResponse(res, 403, 'Your role cannot view newsroom operations.');
    }
    const [counts, upcoming, recent, reporters] = await Promise.all([
      Workspace.aggregate([{ $group: { _id: { kind: '$kind', status: '$status' }, count: { $sum: 1 } } }]),
      Workspace.find({ dueAt: { $gte: new Date() }, status: { $nin: ['published', 'completed', 'archived'] } })
        .sort({ dueAt: 1 }).limit(8).populate('assignedTo', 'fullName username').lean(),
      Workspace.find().sort({ updatedAt: -1 }).limit(8).populate('updatedBy', 'fullName username').lean(),
      User.countDocuments({ isActive: true, role: { $in: ['WRITER', 'EDITOR', 'NEWS_EDITOR', 'MANAGING_EDITOR'] } })
    ]);
    return successResponse(res, 200, 'Newsroom operations summary', { counts, upcoming, recent, reporters });
  } catch (error) { next(error); }
});

router.get('/', async (req, res, next) => {
  try {
    const kind = cleanKind(req.query.kind);
    if (!Workspace.KINDS.includes(kind)) return errorResponse(res, 400, 'Choose a valid newsroom desk.');
    if (!allowedForKind(req.user, kind) && !can(req.user, PERMISSIONS.viewNewsroomDesk)) {
      return errorResponse(res, 403, 'Your role cannot view this newsroom desk.');
    }
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
    const filter = { kind };
    if (STATES.includes(req.query.status)) filter.status = req.query.status;
    if (req.query.mine === 'true') filter.assignedTo = req.user._id;
    const search = plainText(req.query.search, { maxLength: 100 });
    if (search) filter.title = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\    if (search) filter.title = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    const [items, total] = await Promise.all([
      Workspace.find(filter)'), 'i');
    // Sanitize all request-derived values before they reach MongoDB query operators.
    const safeFilter = mongoose.sanitizeFilter(filter);
    const [items, total] = await Promise.all([
      Workspace.find(safeFilter).sort({ dueAt: 1, updatedAt: -1 }).skip((page - 1) * limit).limit(limit)
        .populate('assignedTo', 'fullName username role').populate('createdBy', 'fullName username')
        .populate('updatedBy', 'fullName username').populate('relatedArticle', 'title slug status').lean(),
      Workspace.countDocuments(safeFilter)
    ]);
    return successResponse(res, 200, 'Newsroom desk records', { items, total, page, limit, pages: Math.ceil(total / limit) || 1 });
  } catch (error) { next(error); }
});

router.post('/', async (req, res, next) => {
  try {
    const kind = cleanKind(req.body?.kind);
    if (!Workspace.KINDS.includes(kind)) return errorResponse(res, 400, 'Choose a valid newsroom desk.');
    if (!allowedForKind(req.user, kind)) return errorResponse(res, 403, 'Your role cannot create records for this desk.');
    const title = cleanText(req.body?.title, { maxLength: 180 });
    const body = cleanText(req.body?.body, { maxLength: 12000 });
    const priority = String(req.body?.priority || 'normal').toLowerCase();
    const status = String(req.body?.status || 'planned').toLowerCase();
    if (!title) return errorResponse(res, 400, 'A title is required.');
    if (!PRIORITIES.includes(priority) || !STATES.includes(status)) return errorResponse(res, 400, 'Invalid priority or status.');
    let dueAt = asDate(req.body?.dueAt);
    if (dueAt && Number.isNaN(dueAt.getTime())) return errorResponse(res, 400, 'Invalid date or deadline.');
    let assignedTo = null;
    if (req.body?.assignedTo) {
      if (!mongoose.isValidObjectId(String(req.body.assignedTo))) return errorResponse(res, 400, 'Choose a valid staff member.');
      const assignedId = new mongoose.Types.ObjectId(String(req.body.assignedTo));
      const person = await User.findOne(mongoose.sanitizeFilter({ _id: assignedId, isActive: true }));
      if (!person || !['WRITER', 'EDITOR', 'NEWS_EDITOR', 'MANAGING_EDITOR', 'ADMIN'].includes(person.role)) {
        return errorResponse(res, 400, 'That account cannot be assigned newsroom work.');
      }
      assignedTo = person._id;
    }
    let relatedArticle = null;
    if (req.body?.relatedArticle) {
      if (!mongoose.isValidObjectId(String(req.body.relatedArticle))) return errorResponse(res, 400, 'Invalid linked article.');
      const articleId = new mongoose.Types.ObjectId(String(req.body.relatedArticle));
      relatedArticle = await Article.exists(mongoose.sanitizeFilter({ _id: articleId }));
      if (!relatedArticle) return errorResponse(res, 404, 'Linked article not found.');
      relatedArticle = relatedArticle._id;
    }
    const item = await Workspace.create({
      kind, title, body, priority, status, dueAt, assignedTo, relatedArticle,
      desk: cleanText(req.body?.desk || 'General', { maxLength: 80 }),
      sourceUrl: safeUrl(req.body?.sourceUrl), mediaUrl: safeUrl(req.body?.mediaUrl),
      tags: Array.isArray(req.body?.tags) ? req.body.tags.slice(0, 12).map((tag) => cleanText(tag, { maxLength: 40 })).filter(Boolean) : [],
      metadata: req.body?.metadata && typeof req.body.metadata === 'object' && !Array.isArray(req.body.metadata) ? req.body.metadata : {},
      createdBy: req.user._id, updatedBy: req.user._id,
      events: [event('created', req.user, '', status)]
    });
    await auditLog.recordSafely({ actor: req.user, action: 'newsroom.workspace_created', entityType: kind, entityId: item._id, entityLabel: title, summary: 'A newsroom operations record was created', details: { kind, status }, req });
    return successResponse(res, 201, 'Newsroom record created', { item });
  } catch (error) { next(error); }
});

router.patch('/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return errorResponse(res, 400, 'Invalid newsroom record.');
    const item = await Workspace.findById(req.params.id);
    if (!item) return errorResponse(res, 404, 'Newsroom record not found.');
    if (!allowedForKind(req.user, item.kind)) return errorResponse(res, 403, 'Your role cannot edit this desk.');
    const before = item.status;
    if (req.body?.title !== undefined) item.title = cleanText(req.body.title, { maxLength: 180 });
    if (req.body?.body !== undefined) item.body = cleanText(req.body.body, { maxLength: 12000 });
    if (req.body?.desk !== undefined) item.desk = cleanText(req.body.desk, { maxLength: 80 });
    if (req.body?.priority !== undefined) {
      if (!PRIORITIES.includes(String(req.body.priority))) return errorResponse(res, 400, 'Invalid priority.');
      item.priority = req.body.priority;
    }
    if (req.body?.status !== undefined) {
      if (!STATES.includes(String(req.body.status))) return errorResponse(res, 400, 'Invalid status.');
      item.status = req.body.status;
    }
    if (req.body?.dueAt !== undefined) {
      const date = asDate(req.body.dueAt);
      if (date && Number.isNaN(date.getTime())) return errorResponse(res, 400, 'Invalid date.');
      item.dueAt = date;
    }
    if (req.body?.sourceUrl !== undefined) item.sourceUrl = safeUrl(req.body.sourceUrl);
    if (req.body?.mediaUrl !== undefined) item.mediaUrl = safeUrl(req.body.mediaUrl);
    if (req.body?.metadata && typeof req.body.metadata === 'object' && !Array.isArray(req.body.metadata)) item.metadata = req.body.metadata;
    item.updatedBy = req.user._id;
    item.events.push(event('updated', req.user, before, item.status, req.body?.note || 'Record updated'));
    await item.save();
    await auditLog.recordSafely({ actor: req.user, action: 'newsroom.workspace_updated', entityType: item.kind, entityId: item._id, entityLabel: item.title, summary: 'A newsroom operations record was updated', details: { from: before, to: item.status }, req });
    return successResponse(res, 200, 'Newsroom record updated', { item });
  } catch (error) { next(error); }
});

router.put('/:id/status', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return errorResponse(res, 400, 'Invalid newsroom record.');
    const item = await Workspace.findById(req.params.id);
    if (!item) return errorResponse(res, 404, 'Newsroom record not found.');
    if (!allowedForKind(req.user, item.kind)) return errorResponse(res, 403, 'Your role cannot change this desk.');
    const status = String(req.body?.status || '').toLowerCase();
    if (!STATES.includes(status)) return errorResponse(res, 400, 'Invalid status.');
    const previous = item.status;
    item.status = status;
    item.updatedBy = req.user._id;
    if (status === 'approved' || status === 'published') item.approvedBy = req.user._id;
    if (status === 'published') item.publishedAt = new Date();
    item.events.push(event('status_changed', req.user, previous, status, req.body?.note));
    await item.save();
    await auditLog.recordSafely({ actor: req.user, action: 'newsroom.workspace_status_changed', entityType: item.kind, entityId: item._id, entityLabel: item.title, summary: 'Newsroom workflow status changed', details: { from: previous, to: status }, req });
    return successResponse(res, 200, 'Newsroom status updated', { item });
  } catch (error) { next(error); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return errorResponse(res, 400, 'Invalid newsroom record.');
    const item = await Workspace.findById(req.params.id);
    if (!item) return errorResponse(res, 404, 'Newsroom record not found.');
    if (!can(req.user, PERMISSIONS.managePlatform)) return errorResponse(res, 403, 'Only platform administrators can delete newsroom records.');
    await item.deleteOne();
    await auditLog.recordSafely({ actor: req.user, action: 'newsroom.workspace_deleted', entityType: item.kind, entityId: item._id, entityLabel: item.title, summary: 'A newsroom operations record was deleted', details: {}, req });
    return successResponse(res, 200, 'Newsroom record deleted', {});
  } catch (error) { next(error); }
});

module.exports = router;
