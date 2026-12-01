const express = require('express');
const bcrypt = require('bcryptjs');
const Article = require('../models/Article');
const GlobalNewsItem = require('../models/GlobalNewsItem');
const Category = require('../models/Category');
const User = require('../models/User');
const WriterProfile = require('../models/WriterProfile');
const ArticleView = require('../models/ArticleView');
const Bookmark = require('../models/Bookmark');
const Follow = require('../models/Follow');
const WriterEarning = require('../models/WriterEarning');
const WriterWeeklyStat = require('../models/WriterWeeklyStat');
const Payout = require('../models/Payout');
const { protect, authorize, requirePermission, can } = require('../middleware/auth');
const { PERMISSIONS } = require('../config/permissions');
const notificationService = require('../services/notificationService');
const geminiService = require('../services/geminiService');
const aiPhotoService = require('../services/aiPhotoService');
const publisherArticleService = require('../services/publisherArticleService');
const workflow = require('../services/articleWorkflow');
const lifecycle = require('../utils/articleLifecycle');
const { successResponse, errorResponse } = require('../utils/apiResponse');
const generateSlug = require('../utils/generateSlug');
const { getWeekBounds, getWriterEarningsSummary } = require('../services/rewardService');
const {
  pagination,
  sortOption,
  articleFilter,
  buildArticleAnalytics,
  topPublishedArticle,
} = require('../utils/writerAnalytics');
const { plainText, cleanText, cleanTags, safeMediaUrl, safeLinkUrl } = require('../utils/textFields');
const storyVideo = require('../services/storyVideo');
const storyMedia = require('../services/storyMedia');
const revisions = require('../utils/articleRevisions');

const router = express.Router();

// Wikimedia Commons search for the writer's article editor.
router.post('/photos/commons', protect, requirePermission([PERMISSIONS.writeStories]), async (req, res, next) => {
  try {
    const topic = plainText(req.body?.topic, { maxLength: 400 });
    if (topic.trim().length < 4) return errorResponse(res, 400, 'Enter at least four characters describing the image');
    const result = await aiPhotoService.search(topic, { limit: 8 });
    return successResponse(res, 200, 'Wikimedia Commons images', { photos: result.photos || [], note: result.note || '' });
  } catch (error) { next(error); }
});

// Create an independently editable, writer-owned RADAR draft from a global lead.
// Writers can publish it from their own account after reviewing the text and image.
router.post('/global-news/:id/draft', protect, requirePermission([PERMISSIONS.writeStories]), async (req, res, next) => {
  try {
    const lead = await GlobalNewsItem.findById(req.params.id);
    if (!lead) return errorResponse(res, 404, 'International news lead not found');
    if (!geminiService.isConfigured()) return errorResponse(res, 503, 'The AI writer is not connected. Ask the newsroom to configure GEMINI_API_KEY.');
    const category = await Category.findOne({ slug: 'world', isActive: { $ne: false } });
    if (!category) return errorResponse(res, 503, 'The World category is not available.');
    const research = lead.sourceContent
      ? { status: lead.extractionStatus || 'extracted', text: lead.sourceContent, title: lead.title, author: lead.sourceAuthor || '', publishedAt: lead.sourcePublishedAt || '', images: lead.sourceImages || [], wordCount: lead.sourceWordCount || 0, url: lead.link }
      : await publisherArticleService.fetchPublisherArticle(lead.link);
    const draft = await geminiService.writeGlobalNewsDraft({
      title: lead.title, sourceTitle: research.title || lead.title,
      description: research.description || lead.description, sourceContent: research.text || '',
      sourceAuthor: research.author || '', sourcePublishedAt: research.publishedAt || '',
      extractionStatus: research.status || 'unavailable', sourceName: lead.sourceName,
      sourceUrl: research.url || lead.link, region: lead.region,
    });
    let imageUrl = (research.images || []).find((entry) => entry?.url)?.url || lead.imageUrl || '';
    let imageCredit = imageUrl ? (lead.imageCredit || lead.sourceName || 'Original publisher') : '';
    let imageSourceUrl = imageUrl ? (lead.imageSourceUrl || lead.link) : '';
    let imageCaption = imageUrl ? (lead.imageCaption || 'Original publisher image; verify reuse rights before publication.') : '';
    if (!imageUrl) {
      const commons = await aiPhotoService.search(draft.title || lead.title, { limit: 1 }).catch(() => ({ photos: [] }));
      const photo = commons.photos?.[0];
      if (photo?.url) {
        imageUrl = photo.url; imageCredit = photo.credit || 'Wikimedia Commons contributor';
        imageSourceUrl = photo.pageUrl || photo.originalUrl || ''; imageCaption = photo.why || draft.title;
      }
    }
    const sourceUrl = research.url || lead.link;
    const article = await Article.create({
      title: plainText(draft.title, { maxLength: 200 }),
      slug: (generateSlug(draft.title) || 'world-news') + '-' + Date.now(),
      summary: cleanText(draft.summary, { maxLength: 600 }),
      metaDescription: plainText(draft.metaDescription || draft.summary, { maxLength: 200 }),
      content: cleanText(draft.content, { maxLength: 60000 }),
      featuredImage: safeMediaUrl(imageUrl), imageCredit: plainText(imageCredit, { maxLength: 160 }),
      imageCaption: plainText(imageCaption, { maxLength: 240 }), imageSourceUrl: safeMediaUrl(imageSourceUrl),
      sourceResearch: { extractionStatus: research.status || 'unavailable', sourceWordCount: research.wordCount || 0, sourceAuthor: research.author || '', sourcePublishedAt: research.publishedAt || '', extractedAt: research.extractedAt || null, originalUrl: sourceUrl, usedFullSource: Boolean(draft.research?.usedFullSource) },
      author: req.user._id, category: category._id, tags: cleanTags(draft.tags, { max: 6 }),
      language: 'en', country: lead.region || 'WORLD', aiGenerated: true, status: 'draft',
      sources: [{ title: research.title || lead.title, organization: lead.sourceName, url: sourceUrl, type: 'link', accessedAt: new Date(), verificationStatus: 'pending', addedBy: req.user._id }],
      reviewEvents: [{ from: 'new', to: 'draft', by: req.user._id, note: 'Writer-created international draft. Verify facts, source and image reuse rights before publication.', at: new Date() }],
    });
    return successResponse(res, 201, 'International story saved to your drafts. Review it before publishing.', { article, research: draft.research || null });
  } catch (error) {
    if (error.code === 'AI_NOT_CONFIGURED') return errorResponse(res, 503, error.message);
    if (String(error.code || '').startsWith('AI_')) return errorResponse(res, 502, error.message);
    next(error);
  }
});

router.post('/apply', protect, async (req, res, next) => {
  try {
    const { fullName, username, bio, profileImage, country, language, reasonForWriting } = req.body;
    const existing = await WriterProfile.findOne({ user: req.user._id });
    if (existing) {
      // A rejected writer can ask again; anyone else already has an open application.
      if (existing.status !== 'rejected') {
        return errorResponse(res, 400, 'Application already submitted');
      }
      existing.reasonForWriting = cleanText(reasonForWriting, { maxLength: 1000 }) || existing.reasonForWriting;
      existing.status = 'pending';
      await existing.save();
      req.user.writerStatus = 'pending';
      await req.user.save();
      return successResponse(res, 200, 'Writer application resubmitted', { profile: existing });
    }

    const profile = await WriterProfile.create({
      user: req.user._id,
      fullName: plainText(fullName, { maxLength: 80 }) || req.user.fullName,
      username: plainText(username, { maxLength: 30 }) || req.user.username,
      bio: cleanText(bio, { maxLength: 500 }),
      profileImage: safeMediaUrl(profileImage),
      country: plainText(country, { maxLength: 60 }),
      language: plainText(language, { maxLength: 8 }),
      reasonForWriting: cleanText(reasonForWriting, { maxLength: 1000 }),
      status: 'pending'
    });

    // Applying does not make anyone a writer - an ADMIN has to approve it first,
    // so the account keeps its READER role until then.
    req.user.writerStatus = 'pending';
    req.user.writerProfile = profile._id;
    await req.user.save();

    return successResponse(res, 201, 'Writer application submitted', { profile });
  } catch (error) {
    next(error);
  }
});

// Lets the writer area show the truth about where the reader stands.
// Under /me because GET /api/writers/:id already belongs to the public directory.
router.get('/me/status', protect, async (req, res, next) => {
  try {
    const profile = await WriterProfile.findOne({ user: req.user._id }).select('status createdAt updatedAt');
    return successResponse(res, 200, 'Writer status', {
      role: req.user.role,
      writerStatus: req.user.writerStatus,
      application: profile || null
    });
  } catch (error) {
    next(error);
  }
});

router.post('/articles', protect, requirePermission([PERMISSIONS.writeStories]), async (req, res, next) => {
  try {
    const { title, summary, content, category, tags = [], featuredImage, imageCredit, imageCaption, imageSourceUrl, videoUrl, media } = req.body;
    if (!title || !summary || !content || !category) {
      return errorResponse(res, 400, 'Title, summary, content and category are required');
    }

    const video = storyVideo.resolve(videoUrl);
    if (!video.ok) return errorResponse(res, 400, video.reason);
    const extra = storyMedia.normalize(media);
    if (!extra.ok) return errorResponse(res, 400, extra.reason);

    // Cleaning happens after the presence check so an all-markup title is
    // refused as missing rather than stored as an empty headline.
    const story = {
      title: plainText(title, { maxLength: 200 }),
      summary: cleanText(summary, { maxLength: 600 }),
      metaDescription: plainText(req.body.metaDescription || summary, { maxLength: 200 }),
      content: cleanText(content, { maxLength: 60000 }),
      featuredImage: safeMediaUrl(featuredImage),
      // A writer attaches the picture, so a writer states where it came from and
      // what it shows. These are the only two lines about the photograph the
      // newsroom publishes, and they are the ones the photographer is owed.
      imageCredit: imageCredit ? plainText(imageCredit, { maxLength: 160 }) : '',
      imageCaption: imageCaption ? plainText(imageCaption, { maxLength: 240 }) : '',
      imageSourceUrl: safeMediaUrl(imageSourceUrl),
      ...video.fields,
      // Everything after the one picture at the top: the second photograph, the
      // wider shot, the clip that comes after the first. Each carries its own
      // caption and credit, which is the part an author would otherwise skip.
      media: extra.media,
      tags: cleanTags(tags)
    };
    if (!story.title || !story.summary || !story.content) {
      return errorResponse(res, 400, 'Title, summary and content have to say something');
    }

    const categoryDoc = await Category.findById(category);
    if (!categoryDoc) {
      return errorResponse(res, 404, 'Category not found');
    }

    const article = await Article.create({
      ...story,
      slug: `${generateSlug(story.title)}-${Date.now()}`,
      author: req.user._id,
      category: categoryDoc._id,
      status: 'draft'
    });

    return successResponse(res, 201, 'Article created', { article });
  } catch (error) {
    next(error);
  }
});

/**
 * The AI writer, opened to every author on staff.
 *
 * An admin has had this since the newsroom panel was built; the request now is
 * that each writer's dashboard can use it too. What is unchanged is the rule
 * the whole workflow stands on - AI writes, a human publishes:
 *
 * - `/ai/generate` answers with text only. Nothing is written to the database
 *   and nothing is published, so an author can see what a machine makes of a
 *   topic before deciding whether it is worth their name.
 * - `/ai/draft` stores that text as a draft owned by the author who asked. It
 *   lands in their shelf like anything else they type, and from there it goes
 *   to an editor through the same submit endpoint a hand-written story uses.
 *   There is no publish path here, and `status` is not accepted from the body.
 * - The story carries `aiGenerated: true`, so the queue, the writer's own list
 *   and an editor can all tell a machine's first draft from a reporter's copy.
 *
 * The Gemini key stays on this server; a writer's browser never sees it. The
 * cost is guarded by the same ten-drafts-an-hour ceiling the admin writer
 * shares, registered on the exact path in app.js.
 */
function cleanDraft(req) {
  const body = req.body || {};
  const video = storyVideo.resolve(body.videoUrl);
  if (!video.ok) {
    const error = new Error(video.reason);
    error.statusCode = 400;
    throw error;
  }
  const extra = storyMedia.normalize(body.media);
  if (!extra.ok) {
    const error = new Error(extra.reason);
    error.statusCode = 400;
    throw error;
  }
  return {
    title: plainText(body.title, { maxLength: 200 }),
    summary: cleanText(body.summary, { maxLength: 600 }),
    content: cleanText(body.content, { maxLength: 60000 }),
    tags: cleanTags(Array.isArray(body.tags) ? body.tags.slice(0, 6) : [], { max: 6 }),
    metaDescription: body.metaDescription ? plainText(body.metaDescription, { maxLength: 200 }) : '',
    featuredImage: safeMediaUrl(body.featuredImage),
    imageCredit: body.imageCredit ? plainText(body.imageCredit, { maxLength: 160 }) : '',
    imageCaption: body.imageCaption ? plainText(body.imageCaption, { maxLength: 240 }) : '',
    imageSourceUrl: safeMediaUrl(body.imageSourceUrl),
    ...video.fields,
    media: extra.media,
    category: body.category
  };
}

router.post('/ai/generate', protect, requirePermission([PERMISSIONS.writeStories]), async (req, res, next) => {
  try {
    const { topic, angle, audience } = req.body || {};
    if (!topic || String(topic).trim().length < 6) {
      return errorResponse(res, 400, 'Describe the topic the draft should cover');
    }
    if (!geminiService.isConfigured()) {
      return errorResponse(res, 503, 'The AI writer is not connected yet. Ask the newsroom to set its Gemini key.');
    }

    const draft = await geminiService.writeStory({
      topic: plainText(topic, { maxLength: 500 }),
      angle: angle ? plainText(angle, { maxLength: 500 }) : '',
      audience: audience === 'world' ? 'world' : 'rwanda'
    });

    // A draft, not a story: it has no slug, no author and no place on the site
    // until the writer who asked for it saves it as their own.
    return successResponse(res, 200, 'Draft ready for you to check', draft);
  } catch (error) {
    if (error.code === 'AI_NOT_CONFIGURED') return errorResponse(res, 503, error.message);
    if (String(error.code || '').startsWith('AI_')) return errorResponse(res, 502, error.message);
    return next(error);
  }
});

router.post('/ai/draft', protect, requirePermission([PERMISSIONS.writeStories]), async (req, res, next) => {
  try {
    const draft = cleanDraft(req);
    if (!draft.title || !draft.summary || !draft.content) {
      return errorResponse(res, 400, 'Title, summary and content have to say something');
    }

    const categoryDoc = await Category.findById(draft.category);
    if (!categoryDoc) return errorResponse(res, 404, 'Category not found');

    const baseSlug = generateSlug(draft.title) || 'inkuru';
    const article = await Article.create({
      ...draft,
      slug: `${baseSlug}-${Date.now()}`,
      author: req.user._id,
      category: categoryDoc._id,
      language: 'en',
      aiGenerated: true,
      // Always a draft. The author reviews it, then submits it for an editor to
      // decide on - the same route their own writing takes.
      status: 'draft',
      reviewEvents: [{
        from: 'draft',
        to: 'draft',
        by: req.user._id,
        note: 'Saved from the AI writer as a draft for the author to check',
        at: new Date()
      }]
    });

    return successResponse(res, 201, 'Draft saved', { article });
  } catch (error) {
    if (error.code === '11000') return errorResponse(res, 409, 'That draft is already on your shelf');
    return next(error);
  }
});

// The writer's own shelf: paginated, filterable, searchable - and always fenced
// to author: req.user._id, so no listing can surface another author's story.
router.get('/articles', protect, async (req, res, next) => {
  try {
    const { page, limit, skip } = pagination(req.query);
    const filter = articleFilter(req.user._id, { status: req.query.status, search: req.query.search });
    const [articles, total] = await Promise.all([
      Article.find(filter).sort(sortOption(req.query.sort)).skip(skip).limit(limit).lean(),
      Article.countDocuments(filter),
    ]);
    return successResponse(res, 200, 'Writer articles fetched', {
      articles: articles.map((article) => ({ ...article, actions: workflow.authorActions(article, req.user) })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    next(error);
  }
});

router.get('/articles/:id', protect, async (req, res, next) => {
  try {
    const article = await Article.findOne({ _id: req.params.id, author: req.user._id });
    if (!article) return errorResponse(res, 404, 'Article not found');
    return successResponse(res, 200, 'Article fetched', {
      article,
      actions: workflow.authorActions(article, req.user),
    });
  } catch (error) {
    next(error);
  }
});

// A writer owns the text of their story and nothing else. Everything that moves
// money (validViews, earnings), decides review (status, publishedAt) or claims
// authorship has to be set by the review endpoints or by an admin, never by the
// body of this request. The photo lines are theirs: they attached the picture, so
// they say who took it and what it shows.
const WRITER_EDITABLE_FIELDS = [
  'title', 'summary', 'metaDescription', 'content', 'category', 'featuredImage', 'tags', 'language',
  'imageCredit', 'imageCaption', 'imageSourceUrl'
];

// What a writer may not touch is what a reader would misread as the newsroom's
// own word: whether the copy is paid for, and whether we have corrected it.
// Those are an editor's signature, and they live on
// PUT /editor/articles/:id/disclosure, not on this request.

// Each editable field is cleaned the way readers will see it: a headline has to
// stay one plain line, the body keeps its paragraphs, an image stays a link.
const STORY_CLEANERS = {
  title: (value) => plainText(value, { maxLength: 200 }),
  summary: (value) => cleanText(value, { maxLength: 600 }),
  metaDescription: (value) => plainText(value, { maxLength: 200 }),
  content: (value) => cleanText(value, { maxLength: 60000 }),
  featuredImage: (value) => safeMediaUrl(value),
  imageCredit: (value) => plainText(value, { maxLength: 160 }),
  imageCaption: (value) => plainText(value, { maxLength: 240 }),
  imageSourceUrl: (value) => safeMediaUrl(value),
  tags: (value) => cleanTags(value),
  language: (value) => plainText(value, { maxLength: 8 })
};

// Fields that a story cannot be shown without, so an edit that empties one of
// them is refused instead of silently blanking the headline in every card.
const REQUIRED_STORY_FIELDS = ['title', 'summary', 'content'];

router.put('/articles/:id', protect, async (req, res, next) => {
  try {
    const article = await Article.findOne({ _id: req.params.id, author: req.user._id });
    if (!article) return errorResponse(res, 404, 'Article not found');
    // A story in an editor's hands cannot be rewritten underneath them: the
    // version they are judging has to be the version they sign off. Staff
    // accounts are their own editors, so the lock does not apply to them.
    const staff = can(req.user, PERMISSIONS.review);
    if (!staff && ['pending_review', 'approved'].includes(article.status)) {
      return errorResponse(res, 409, 'This story is in review and cannot be edited. Ask an editor to send it back first.');
    }

    const changes = {};
    for (const field of WRITER_EDITABLE_FIELDS) {
      if (req.body[field] === undefined) continue;
      const cleaned = STORY_CLEANERS[field] ? STORY_CLEANERS[field](req.body[field]) : req.body[field];
      if (!cleaned && REQUIRED_STORY_FIELDS.includes(field)) {
        return errorResponse(res, 400, `The ${field} has to say something`);
      }
      changes[field] = cleaned;
    }

    // A video is one field in the form and three on the story - what was typed,
    // which player it needs, and the address the page may load - so it is read
    // here rather than through the per-field cleaners above.
    if (req.body.videoUrl !== undefined) {
      const video = storyVideo.resolve(req.body.videoUrl);
      if (!video.ok) return errorResponse(res, 400, video.reason);
      Object.assign(changes, video.fields);
    }

    // The extra pictures and clips are a list the author assembles in the form,
    // so the whole list is read at once rather than field by field. A save that
    // says nothing about them leaves the story's gallery alone; an empty list is
    // the author saying "take them off".
    if (req.body.media !== undefined) {
      const extra = storyMedia.normalize(req.body.media);
      if (!extra.ok) return errorResponse(res, 400, extra.reason);
      changes.media = extra.media;
    }

    // Remember what readers had already been shown before this text replaces it.
    // Computed here, while the old copy is still on the document.
    const replaced = revisions.beforeEdit(article, changes);

    Object.assign(article, changes);
    if (changes.title) {
      article.slug = `${generateSlug(changes.title)}-${Date.now()}`;
    }
    article.updatedAt = new Date();
    await article.save();
    if (replaced) {
      await revisions.append(Article, article._id, replaced, req.user._id,
        cleanText(req.body?.editNote, { maxLength: 300 }));
    }

    // An editor asked for something specific. The next save means the author has
    // answered it, so the story goes back to the queue by itself rather than
    // sitting rejected until the writer finds a button.
    if (article.status === 'rejected') {
      const result = await workflow.moveStory({ article, to: 'pending_review', by: req.user });
      if (result.error) return errorResponse(res, result.status, result.error);
      return successResponse(res, 200, 'Article updated and sent back for review', { article: result.article });
    }
    return successResponse(res, 200, 'Article updated', { article });
  } catch (error) {
    next(error);
  }
});

/**
 * What the story is standing on.
 *
 * An author can name their sources; only the desk can say one has been checked.
 * So this request can create a source and nothing else: the status is forced to
 * `pending`, and `reviewedBy`/`reviewNote` are not even readable by the author
 * (they are `select: false` on the schema). A source is capped at twenty per
 * story because a list that long has stopped being evidence and started being
 * decoration.
 */
const SOURCE_TYPES = ['link', 'document', 'interview', 'official-data', 'observation'];

router.post('/articles/:id/sources', protect, async (req, res, next) => {
  try {
    const article = await Article.findOne({ _id: req.params.id, author: req.user._id });
    if (!article) return errorResponse(res, 404, 'Article not found');

    const body = req.body || {};
    const title = plainText(body.title, { maxLength: 200 });
    const url = safeLinkUrl(body.url);
    // A source has to be checkable by somebody: either it has an address, or it
    // is a person or a document the writer can name.
    if (!title && !url) return errorResponse(res, 400, 'Say what the source is, or where it is');
    if ((article.sources || []).length >= 20) {
      return errorResponse(res, 409, 'This story already lists twenty sources');
    }

    const source = {
      title,
      organization: plainText(body.organization, { maxLength: 160 }),
      url,
      type: SOURCE_TYPES.includes(body.type) ? body.type : 'link',
      quote: cleanText(body.quote, { maxLength: 600 }),
      accessedAt: body.accessedAt && !Number.isNaN(new Date(body.accessedAt).getTime())
        ? new Date(body.accessedAt)
        : undefined,
      verificationStatus: 'pending',
      addedBy: req.user._id,
      at: new Date(),
    };
    article.sources.push(source);
    await article.save();

    const added = article.sources[article.sources.length - 1];
    return successResponse(res, 201, 'Source added', { sources: article.sources, sourceId: added._id });
  } catch (error) {
    next(error);
  }
});

// Withdrawing a source the desk has already ruled on would delete the ruling with
// it, so a verified or rejected line stays until staff remove it.
router.delete('/articles/:id/sources/:sourceId', protect, async (req, res, next) => {
  try {
    const article = await Article.findOne({ _id: req.params.id, author: req.user._id });
    if (!article) return errorResponse(res, 404, 'Article not found');

    const source = article.sources.id(req.params.sourceId);
    if (!source) return errorResponse(res, 404, 'That source is not on this story');
    if (source.verificationStatus !== 'pending' && !can(req.user, PERMISSIONS.correct)) {
      return errorResponse(res, 409, 'The desk has already judged this source. Ask an editor to remove it.');
    }
    source.deleteOne();
    await article.save();
    return successResponse(res, 200, 'Source removed', { sources: article.sources });
  } catch (error) {
    next(error);
  }
});

// Deleting a story the site has already served would leave a dead link in every
// feed and search result that carried it, so a live or in-review story has to be
// taken down by an editor instead.
router.delete('/articles/:id', protect, async (req, res, next) => {
  try {
    const article = await Article.findOne({ _id: req.params.id, author: req.user._id });
    if (!article) return errorResponse(res, 404, 'Article not found');
    if (!workflow.DELETABLE_STATES.includes(article.status)) {
      return errorResponse(res, 409, 'A story that is live or in review cannot be deleted. Unpublish it first.');
    }
    await article.deleteOne();
    return successResponse(res, 200, 'Article deleted');
  } catch (error) {
    next(error);
  }
});

// The author's side of the lifecycle. A writer may send a story to review, take
// back something that has not been read yet, and (for staff accounts) publish
// directly. What they may not do is jump a story that is sitting in front of an
// editor, so that rule lives in the lifecycle, not in the UI.
router.post('/articles/:id/publish', protect, async (req, res, next) => {
  try {
    const article = await workflow.loadOwnStory(req.params.id, req.user._id);
    if (!article) return errorResponse(res, 404, 'Article not found');
    const staff = can(req.user, PERMISSIONS.review);
    if (!staff && article.status !== 'draft') {
      return errorResponse(res, 409, lifecycle.reason(article.status, 'published'));
    }
    const result = await workflow.moveStory({ article, to: 'published', by: req.user });
    if (result.error) return errorResponse(res, result.status, result.error);
    return successResponse(res, 200, result.firstPublish ? 'Article published' : 'Article republished', { article: result.article });
  } catch (error) {
    next(error);
  }
});

// Hand the story to an editor instead of putting it on the site yourself.
router.post('/articles/:id/submit', protect, async (req, res, next) => {
  try {
    const article = await workflow.loadOwnStory(req.params.id, req.user._id);
    if (!article) return errorResponse(res, 404, 'Article not found');
    const notReady = lifecycle.publishable(article);
    if (notReady) return errorResponse(res, 422, `This story is not ready to submit: ${notReady}`);
    const result = await workflow.moveStory({ article, to: 'pending_review', by: req.user });
    if (result.error) return errorResponse(res, result.status, result.error);
    return successResponse(res, 200, 'Article submitted for review', { article: result.article });
  } catch (error) {
    next(error);
  }
});

// Only a story nobody has judged yet can be pulled back; once an editor has
// opened it, taking it away would silently empty their queue.
router.post('/articles/:id/unpublish', protect, async (req, res, next) => {
  try {
    const article = await workflow.loadOwnStory(req.params.id, req.user._id);
    if (!article) return errorResponse(res, 404, 'Article not found');
    if (article.status === 'pending_review') {
      if (workflow.reviewedBySomeoneElse(article, req.user._id)) {
        return errorResponse(res, 409, 'An editor is already reviewing this story, so it cannot be taken back');
      }
    }
    const to = article.status === 'published' ? 'archived' : 'draft';
    const result = await workflow.moveStory({ article, to, by: req.user });
    if (result.error) return errorResponse(res, result.status, result.error);
    return successResponse(res, 200, to === 'archived' ? 'Article unpublished' : 'Article returned to drafts', { article: result.article });
  } catch (error) {
    next(error);
  }
});

// Writers, editors and admins all publish, so all of them have a pay ledger to
// read. These were previously WRITER-only, which made the earnings page throw a
// 403 for staff accounts and leave the UI showing fabricated zeroes.
router.get('/me/earnings', protect, requirePermission([PERMISSIONS.writeStories]), async (req, res, next) => {
  try {
    const earnings = await WriterEarning.find({ writerId: req.user._id }).sort({ weekStart: -1 });
    return successResponse(res, 200, 'Writer earnings', { earnings });
  } catch (error) {
    next(error);
  }
});

router.get('/me/payouts', protect, requirePermission([PERMISSIONS.writeStories]), async (req, res, next) => {
  try {
    const payouts = await Payout.find({ writerId: req.user._id }).sort({ requestedAt: -1 });
    return successResponse(res, 200, 'Writer payouts', { payouts });
  } catch (error) {
    next(error);
  }
});

router.get('/me/dashboard', protect, requirePermission([PERMISSIONS.writeStories]), async (req, res, next) => {
  try {
    const totalArticles = await Article.countDocuments({ author: req.user._id });
    const publishedArticles = await Article.countDocuments({ author: req.user._id, status: 'published' });
    const pendingArticles = await Article.countDocuments({ author: req.user._id, status: { $in: ['draft', 'pending_review', 'approved', 'rejected'] } });
    const totalValidViews = await Article.aggregate([{ $match: { author: req.user._id } }, { $group: { _id: null, total: { $sum: '$validViews' } } }]);
    const thisWeek = getWeekBounds(new Date());
    const weeklyViews = await Article.aggregate([
      { $match: { author: req.user._id, publishedAt: { $gte: thisWeek.weekStart, $lte: thisWeek.weekEnd } } },
      { $group: { _id: null, total: { $sum: '$validViews' } } }
    ]);
    // Money and the top story come from real records, never a summed placeholder.
    const [earnings, topPerformingArticle] = await Promise.all([
      getWriterEarningsSummary(req.user._id),
      topPublishedArticle(req.user._id),
    ]);
    // Follow.writer references a WriterProfile, not the User account.
    const writerProfile = await WriterProfile.findOne({ user: req.user._id }).select('_id');
    const followersCount = writerProfile ? await Follow.countDocuments({ writer: writerProfile._id }) : 0;
    return successResponse(res, 200, 'Writer dashboard', {
      totalArticles,
      publishedArticles,
      pendingArticles,
      totalValidViews: totalValidViews[0]?.total || 0,
      viewsThisWeek: weeklyViews[0]?.total || 0,
      currentEarnings: earnings.currentEarnings,
      previousWeeklyEarnings: earnings.previousWeeklyEarnings,
      totalEarnings: earnings.totalEarnings,
      // null until the pay job has run at least once - the UI reads this to tell
      // "you earned nothing" apart from "the ledger never computed a week".
      lastComputedWeek: earnings.lastComputedWeek,
      rewardRate: earnings.rewardRate,
      minimumPayout: earnings.minimumPayout,
      topPerformingArticle,
      followersCount
    });
  } catch (error) {
    next(error);
  }
});

// Weekly pay history the reward job has already written but nothing exposed:
// one row per computed week, newest first, straight from WriterWeeklyStat.
router.get('/me/weekly-stats', protect, authorize('WRITER'), async (req, res, next) => {
  try {
    const stats = await WriterWeeklyStat.find({ writerId: req.user._id }).sort({ weekStart: -1 }).lean();
    return successResponse(res, 200, 'Writer weekly stats', { stats });
  } catch (error) {
    next(error);
  }
});

// Traffic for the writer's own stories, measured from ArticleView rows. An
// unread article returns an empty series and a null average rather than a zero.
router.get('/me/analytics', protect, async (req, res, next) => {
  try {
    const { page, limit, skip } = pagination(req.query);
    const filter = articleFilter(req.user._id, { status: req.query.status, search: req.query.search });
    const sort = req.query.sort ? sortOption(req.query.sort) : { validViews: -1, createdAt: -1 };
    const [articles, total] = await Promise.all([
      Article.find(filter).sort(sort).skip(skip).limit(limit).lean(),
      Article.countDocuments(filter),
    ]);
    const analytics = await buildArticleAnalytics(articles);
    // The actions live on the story rows, not on a separate call: the shelf
    // would otherwise have to ask per row what it is allowed to offer.
    const byId = new Map(articles.map((article) => [String(article._id), article]));
    return successResponse(res, 200, 'Writer article analytics fetched', {
      articles: analytics.map((row) => ({ ...row, actions: workflow.authorActions(byId.get(String(row._id)), req.user) })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    next(error);
  }
});

// Same measurement for one story in the detail view. Ownership is checked in the
// query, so another author's id simply does not exist here.
router.get('/me/analytics/:articleId', protect, async (req, res, next) => {
  try {
    const article = await Article.findOne({ _id: req.params.articleId, author: req.user._id }).lean();
    if (!article) return errorResponse(res, 404, 'Article not found');
    const [analytics] = await buildArticleAnalytics([article]);
    return successResponse(res, 200, 'Writer article analytics fetched', { analytics });
  } catch (error) {
    next(error);
  }
});

router.post('/:id/follow', protect, async (req, res, next) => {
  try {
    let writer = await WriterProfile.findById(req.params.id);
    if (!writer) {
      writer = await WriterProfile.findOne({ user: req.params.id });
    }
    if (!writer) return errorResponse(res, 404, 'Writer not found');
    const follow = await Follow.findOneAndUpdate(
      { follower: req.user._id, writer: writer._id },
      { $setOnInsert: { follower: req.user._id, writer: writer._id } },
      { upsert: true, new: true }
    );
    return successResponse(res, 201, 'Following writer', { follow });
  } catch (error) {
    next(error);
  }
});

router.delete('/:id/follow', protect, async (req, res, next) => {
  try {
    let writer = await WriterProfile.findById(req.params.id);
    if (!writer) {
      writer = await WriterProfile.findOne({ user: req.params.id });
    }
    if (!writer) return errorResponse(res, 404, 'Writer not found');
    await Follow.deleteOne({ follower: req.user._id, writer: writer._id });
    return successResponse(res, 200, 'Unfollowed writer');
  } catch (error) {
    next(error);
  }
});

router.get('/:id/follow/status', protect, async (req, res, next) => {
  try {
    let writer = await WriterProfile.findById(req.params.id);
    if (!writer) {
      writer = await WriterProfile.findOne({ user: req.params.id });
    }
    if (!writer) return errorResponse(res, 404, 'Writer not found');
    const follow = await Follow.findOne({ follower: req.user._id, writer: writer._id });
    return successResponse(res, 200, 'Follow status', { isFollowing: !!follow });
  } catch (error) {
    next(error);
  }
});

router.get('/me/following', protect, async (req, res, next) => {
  try {
    const follows = await Follow.find({ follower: req.user._id }).populate('writer');
    return successResponse(res, 200, 'Following list', { follows });
  } catch (error) {
    next(error);
  }
});

router.post('/articles/:id/bookmark', protect, async (req, res, next) => {
  try {
    const article = await Article.findById(req.params.id);
    if (!article) return errorResponse(res, 404, 'Article not found');
    const bookmark = await Bookmark.findOneAndUpdate(
      { article: article._id, user: req.user._id },
      { $setOnInsert: { article: article._id, user: req.user._id } },
      { upsert: true, new: true }
    );
    return successResponse(res, 200, 'Article bookmarked', { bookmark });
  } catch (error) {
    next(error);
  }
});

router.delete('/articles/:id/bookmark', protect, async (req, res, next) => {
  try {
    await Bookmark.deleteOne({ article: req.params.id, user: req.user._id });
    return successResponse(res, 200, 'Bookmark removed');
  } catch (error) {
    next(error);
  }
});

router.get('/users/me/bookmarks', protect, async (req, res, next) => {
  try {
    const bookmarks = await Bookmark.find({ user: req.user._id }).populate('article');
    return successResponse(res, 200, 'Bookmarks', { bookmarks });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
