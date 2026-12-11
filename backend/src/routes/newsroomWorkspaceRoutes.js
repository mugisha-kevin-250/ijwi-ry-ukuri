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
const STAFF_ROLES = ['WRITER', 'EDITOR', 'NEWS_EDITOR', 'MANAGING_EDITOR', 'ADMIN'];
function getKindFilter(value) {
  switch (String(value || '').toLowerCase()) {
    case 'calendar': return { kind: 'calendar' };
    case 'source_note': return { kind: 'source_note' };
    case 'correction': return { kind: 'correction' };
    case 'breaking_coverage': return { kind: 'breaking_coverage' };
    case 'live_update': return { kind: 'live_update' };
    case 'investigation': return { kind: 'investigation' };
    case 'media_asset': return { kind: 'media_asset' };
    case 'podcast_episode': return { kind: 'podcast_episode' };
    case 'social_post': return { kind: 'social_post' };
    case 'newsletter_campaign': return { kind: 'newsletter_campaign' };
    case 'newsroom_message': return { kind: 'newsroom_message' };
    case 'reader_alert': return { kind: 'reader_alert' };
    default: return null;
  }
}

function getStateFilter(value) {
  switch (String(value || '').toLowerCase()) {
    case 'idea': return { status: 'idea' };
    case 'planned': return { status: 'planned' };
    case 'in_progress': return { status: 'in_progress' };
    case 'needs_review': return { status: 'needs_review' };
    case 'approved': return { status: 'approved' };
    case 'scheduled': return { status: 'scheduled' };
    case 'published': return { status: 'published' };
    case 'completed': return { status: 'completed' };
    case 'blocked': return { status: 'blocked' };
    case 'archived': return { status: 'archived' };
    default: return null;
  }
}

const hasAny = (user, permissions) => permissions.some((permission) => can(user, permission));
const asDate = (value) => value ? new Date(value) : null;
const objectId = (value) => mongoose.isValidObjectId(value) ? new mongoose.Types.ObjectId(String(value)) : null;

function allowedForKind(user, kind) {
  return Boolean(MANAGE_KINDS[kind] && hasAny(user, MANAGE_KINDS[kind]));
}

function event(action, user, from = '', to = '', note = '') {
  return {
    action,
    by: user._id,
    from,
    to,
    note: cleanText(note, { maxLength: 500 }),
    at: new Date(),
  };
}

function safeUrl(value) {
  const raw = plainText(value, { maxLength: 2048 });
  if (!raw) return '';
  try {
    const url = new URL(raw);
    return ['https:', 'http:'].includes(url.protocol) ? url.toString() : '';
  } catch {
    return '';
  }
}

function getKind(value) {
  return getKindFilter(value)?.kind || null;
}

function getState(value) {
  const requested = String(value || '').toLowerCase();
  return STATES.find((state) => state === requested) || null;
}

function getPriority(value) {
  const requested = String(value || '').toLowerCase();
  return PRIORITIES.find((priority) => priority === requested) || null;
}

async function findWorkspaceRecord(id) {
  const safeId = objectId(id);
  if (!safeId) return null;
  return Workspace.findOne(mongoose.sanitizeFilter({ _id: safeId }));
}

router.get('/summary', async (req, res, next) => {
  try {
    if (!can(req.user, PERMISSIONS.viewNewsroomDesk) && !can(req.user, PERMISSIONS.review)) {
      return errorResponse(res, 403, 'Your role cannot view newsroom operations.');
    }

    const [counts, upcoming, recent, reporters] = await Promise.all([
      Workspace.aggregate([
        { $group: { _id: { kind: '$kind', status: '$status' }, count: { $sum: 1 } } },
      ]),
      Workspace.find({
        dueAt: { $gte: new Date() },
        status: { $nin: ['published', 'completed', 'archived'] },
      }).sort({ dueAt: 1 }).limit(8).populate('assignedTo', 'fullName username').lean(),
      Workspace.find().sort({ updatedAt: -1 }).limit(8).populate('updatedBy', 'fullName username').lean(),
      User.countDocuments({
        isActive: true,
        role: { $in: ['WRITER', 'EDITOR', 'NEWS_EDITOR', 'MANAGING_EDITOR'] },
      }),
    ]);

    return successResponse(res, 200, 'Newsroom operations summary', {
      counts, upcoming, recent, reporters,
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const kindFilter = getKindFilter(req.query.kind);
    const kind = kindFilter?.kind || null;
    if (!kind) return errorResponse(res, 400, 'Choose a valid newsroom desk.');
    if (!allowedForKind(req.user, kind) && !can(req.user, PERMISSIONS.viewNewsroomDesk)) {
      return errorResponse(res, 403, 'Your role cannot view this newsroom desk.');
    }

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
    const statusFilter = getStateFilter(req.query.status);
    const mineOnly = req.query.mine === 'true';
    const search = plainText(req.query.search, { maxLength: 100 }).toLocaleLowerCase();

    // Keep MongoDB selectors static. Department, status, assignment and search
    // filters are applied to the bounded newsroom result set in application code,
    // so request values can never become part of a database query expression.
    const records = await Workspace.find({})
      .sort({ dueAt: 1, updatedAt: -1 })
      .limit(5000)
      .populate('assignedTo', 'fullName username role')
      .populate('createdBy', 'fullName username')
      .populate('updatedBy', 'fullName username')
      .populate('relatedArticle', 'title slug status')
      .lean();

    const filtered = records.filter((record) => {
      if (record.kind !== kind) return false;
      if (statusFilter && record.status !== statusFilter.status) return false;
      if (mineOnly && String(record.assignedTo?._id || record.assignedTo || '') !== String(req.user._id)) return false;
      if (search && !String(record.title || '').toLocaleLowerCase().includes(search)) return false;
      return true;
    });
    const total = filtered.length;
    const items = filtered.slice((page - 1) * limit, page * limit);

    return successResponse(res, 200, 'Newsroom desk records', {
      items, total, page, limit, pages: Math.ceil(total / limit) || 1,
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const kind = getKind(req.body?.kind);
    if (!kind) return errorResponse(res, 400, 'Choose a valid newsroom desk.');
    if (!allowedForKind(req.user, kind)) {
      return errorResponse(res, 403, 'Your role cannot create records for this desk.');
    }

    const title = cleanText(req.body?.title, { maxLength: 180 });
    const body = cleanText(req.body?.body, { maxLength: 12000 });
    const priority = getPriority(req.body?.priority || 'normal');
    const status = getState(req.body?.status || 'planned');
    if (!title) return errorResponse(res, 400, 'A title is required.');
    if (!priority || !status) return errorResponse(res, 400, 'Invalid priority or status.');

    const dueAt = asDate(req.body?.dueAt);
    if (dueAt && Number.isNaN(dueAt.getTime())) {
      return errorResponse(res, 400, 'Invalid date or deadline.');
    }

    let assignedTo = null;
    if (req.body?.assignedTo) {
      const assignedId = objectId(req.body.assignedTo);
      if (!assignedId) return errorResponse(res, 400, 'Choose a valid staff member.');
      const person = await User.findOne(mongoose.sanitizeFilter({ _id: assignedId, isActive: true }));
      if (!person || !STAFF_ROLES.includes(person.role)) {
        return errorResponse(res, 400, 'That account cannot be assigned newsroom work.');
      }
      assignedTo = person._id;
    }

    let relatedArticle = null;
    if (req.body?.relatedArticle) {
      const articleId = objectId(req.body.relatedArticle);
      if (!articleId) return errorResponse(res, 400, 'Invalid linked article.');
      const article = await Article.findOne(mongoose.sanitizeFilter({ _id: articleId })).select('_id').lean();
      if (!article) return errorResponse(res, 404, 'Linked article not found.');
      relatedArticle = article._id;
    }

    const item = await Workspace.create({
      kind,
      title,
      body,
      priority,
      status,
      dueAt,
      assignedTo,
      relatedArticle,
      desk: cleanText(req.body?.desk || 'General', { maxLength: 80 }),
      sourceUrl: safeUrl(req.body?.sourceUrl),
      mediaUrl: safeUrl(req.body?.mediaUrl),
      tags: Array.isArray(req.body?.tags)
        ? req.body.tags.slice(0, 12).map((tag) => cleanText(tag, { maxLength: 40 })).filter(Boolean)
        : [],
      metadata: req.body?.metadata && typeof req.body.metadata === 'object' && !Array.isArray(req.body.metadata)
        ? req.body.metadata
        : {},
      createdBy: req.user._id,
      updatedBy: req.user._id,
      events: [event('created', req.user, '', status)],
    });

    await auditLog.recordSafely({
      actor: req.user,
      action: 'newsroom.workspace_created',
      entityType: kind,
      entityId: item._id,
      entityLabel: title,
      summary: 'A newsroom operations record was created',
      details: { kind, status },
      req,
    });

    return successResponse(res, 201, 'Newsroom record created', { item });
  } catch (error) {
    return next(error);
  }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const item = await findWorkspaceRecord(req.params.id);
    if (!item) return errorResponse(res, 404, 'Newsroom record not found.');
    if (!allowedForKind(req.user, item.kind)) {
      return errorResponse(res, 403, 'Your role cannot edit this desk.');
    }

    const previousStatus = item.status;
    if (req.body?.title !== undefined) {
      const title = cleanText(req.body.title, { maxLength: 180 });
      if (!title) return errorResponse(res, 400, 'A title is required.');
      item.title = title;
    }
    if (req.body?.body !== undefined) item.body = cleanText(req.body.body, { maxLength: 12000 });
    if (req.body?.desk !== undefined) item.desk = cleanText(req.body.desk, { maxLength: 80 });
    if (req.body?.priority !== undefined) {
      const priority = getPriority(req.body.priority);
      if (!priority) return errorResponse(res, 400, 'Invalid priority.');
      item.priority = priority;
    }
    if (req.body?.status !== undefined) {
      const status = getState(req.body.status);
      if (!status) return errorResponse(res, 400, 'Invalid status.');
      item.status = status;
    }
    if (req.body?.dueAt !== undefined) {
      const dueAt = asDate(req.body.dueAt);
      if (dueAt && Number.isNaN(dueAt.getTime())) return errorResponse(res, 400, 'Invalid date.');
      item.dueAt = dueAt;
    }
    if (req.body?.sourceUrl !== undefined) item.sourceUrl = safeUrl(req.body.sourceUrl);
    if (req.body?.mediaUrl !== undefined) item.mediaUrl = safeUrl(req.body.mediaUrl);
    if (req.body?.metadata && typeof req.body.metadata === 'object' && !Array.isArray(req.body.metadata)) {
      item.metadata = req.body.metadata;
    }

    item.updatedBy = req.user._id;
    item.events.push(event('updated', req.user, previousStatus, item.status, req.body?.note || 'Record updated'));
    await item.save();

    await auditLog.recordSafely({
      actor: req.user,
      action: 'newsroom.workspace_updated',
      entityType: item.kind,
      entityId: item._id,
      entityLabel: item.title,
      summary: 'A newsroom operations record was updated',
      details: { from: previousStatus, to: item.status },
      req,
    });

    return successResponse(res, 200, 'Newsroom record updated', { item });
  } catch (error) {
    return next(error);
  }
});

router.put('/:id/status', async (req, res, next) => {
  try {
    const item = await findWorkspaceRecord(req.params.id);
    if (!item) return errorResponse(res, 404, 'Newsroom record not found.');
    if (!allowedForKind(req.user, item.kind)) {
      return errorResponse(res, 403, 'Your role cannot change this desk.');
    }

    const status = getState(req.body?.status);
    if (!status) return errorResponse(res, 400, 'Invalid status.');
    const previousStatus = item.status;
    item.status = status;
    item.updatedBy = req.user._id;
    if (status === 'approved' || status === 'published') item.approvedBy = req.user._id;
    if (status === 'published') item.publishedAt = new Date();
    item.events.push(event('status_changed', req.user, previousStatus, status, req.body?.note));
    await item.save();

    await auditLog.recordSafely({
      actor: req.user,
      action: 'newsroom.workspace_status_changed',
      entityType: item.kind,
      entityId: item._id,
      entityLabel: item.title,
      summary: 'Newsroom workflow status changed',
      details: { from: previousStatus, to: status },
      req,
    });

    return successResponse(res, 200, 'Newsroom status updated', { item });
  } catch (error) {
    return next(error);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const item = await findWorkspaceRecord(req.params.id);
    if (!item) return errorResponse(res, 404, 'Newsroom record not found.');
    if (!can(req.user, PERMISSIONS.managePlatform)) {
      return errorResponse(res, 403, 'Only platform administrators can delete newsroom records.');
    }

    await item.deleteOne();
    await auditLog.recordSafely({
      actor: req.user,
      action: 'newsroom.workspace_deleted',
      entityType: item.kind,
      entityId: item._id,
      entityLabel: item.title,
      summary: 'A newsroom operations record was deleted',
      details: {},
      req,
    });

    return successResponse(res, 200, 'Newsroom record deleted', {});
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
