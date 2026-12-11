const mongoose = require('mongoose');

const EVENT_KINDS = [
  'calendar', 'source_note', 'correction', 'breaking_coverage', 'live_update',
  'investigation', 'media_asset', 'podcast_episode', 'social_post',
  'newsletter_campaign', 'newsroom_message', 'reader_alert'
];

const eventSchema = new mongoose.Schema({
  action: { type: String, required: true, maxlength: 60 },
  from: { type: String, default: '' },
  to: { type: String, default: '' },
  note: { type: String, default: '', maxlength: 500 },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  at: { type: Date, default: Date.now }
}, { _id: false });

const newsroomWorkspaceSchema = new mongoose.Schema({
  kind: { type: String, enum: EVENT_KINDS, required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 180 },
  body: { type: String, default: '', maxlength: 12000 },
  status: {
    type: String,
    enum: ['idea', 'planned', 'in_progress', 'needs_review', 'approved', 'scheduled', 'published', 'completed', 'blocked', 'archived'],
    default: 'planned',
    index: true
  },
  priority: { type: String, enum: ['low', 'normal', 'high', 'urgent'], default: 'normal', index: true },
  desk: { type: String, default: 'General', trim: true, maxlength: 80 },
  dueAt: { type: Date, default: null, index: true },
  publishedAt: { type: Date, default: null },
  assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  relatedArticle: { type: mongoose.Schema.Types.ObjectId, ref: 'Article', default: null },
  sourceUrl: { type: String, default: '', maxlength: 2048 },
  mediaUrl: { type: String, default: '', maxlength: 2048 },
  tags: [{ type: String, trim: true, maxlength: 40 }],
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  events: { type: [eventSchema], default: [] }
}, { timestamps: true });

newsroomWorkspaceSchema.index({ kind: 1, status: 1, dueAt: 1 });
newsroomWorkspaceSchema.index({ assignedTo: 1, dueAt: 1 });
newsroomWorkspaceSchema.index({ createdAt: -1 });

newsroomWorkspaceSchema.statics.KINDS = EVENT_KINDS;
module.exports = mongoose.model('NewsroomWorkspace', newsroomWorkspaceSchema);
