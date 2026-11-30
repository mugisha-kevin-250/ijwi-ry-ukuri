const crypto = require('crypto');
const env = require('../config/env');
const GlobalNewsItem = require('../models/GlobalNewsItem');
const GlobalNewsSyncState = require('../models/GlobalNewsSyncState');
const PlatformSetting = require('../models/PlatformSetting');
const geminiService = require('./geminiService');
const aiPhotoService = require('./aiPhotoService');

const MAX_FEEDS = 80;
const MAX_ITEMS_PER_FEED = 60;
const FEED_TIMEOUT_MS = 12000;
const MAX_AGE_DAYS = 30;
const API_URL = 'https://api.worldnewsapi.com/search-news';

function configuredFeeds() {
  let parsed;
  try { parsed = JSON.parse(env.WORLD_NEWS_FEEDS || '[]'); } catch { return []; }
  if (!Array.isArray(parsed)) return [];
  return parsed.slice(0, MAX_FEEDS).filter((feed) => {
    if (!feed || typeof feed.url !== 'string' || typeof feed.name !== 'string') return false;
    try {
      const url = new URL(feed.url);
      return url.protocol === 'https:' && !url.username && !url.password;
    } catch { return false; }
  }).map((feed) => ({
    url: feed.url,
    name: String(feed.name).trim().slice(0, 120),
    region: String(feed.region || 'WORLD').trim().toUpperCase().slice(0, 12),
    language: String(feed.language || 'en').trim().toLowerCase().slice(0, 12),
  })).filter((feed) => feed.name);
}

function decodeXml(value = '') {
  return String(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/\s+/g, ' ').trim();
}
function tag(block, name) {
  const match = block.match(new RegExp('<(?:[\\w.-]+:)?' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?' + name + '\\s*>', 'i'));
  return match ? decodeXml(match[1]) : '';
}
function safeLink(raw, base) {
  try {
    const url = new URL(raw, base);
    return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : '';
  } catch { return ''; }
}
function imageFromFeed(block, base) {
  const mediaTags = String(block).match(/<(?:enclosure|media:content|media:thumbnail)\b[^>]*>/gi) || [];
  for (const mediaTag of mediaTags) {
    const raw = (mediaTag.match(/url=["']([^"']+)["']/i) || [])[1] || '';
    const type = (mediaTag.match(/type=["']([^"']+)["']/i) || [])[1] || '';
    const medium = (mediaTag.match(/medium=["']([^"']+)["']/i) || [])[1] || '';
    const isThumbnail = /media:thumbnail/i.test(mediaTag);
    if (isThumbnail || /^image\//i.test(type) || /^image$/i.test(medium) || /\.(?:jpe?g|png|webp|gif)(?:[?#]|$)/i.test(raw)) {
      const safe = safeLink(raw, base);
      if (safe) return safe;
    }
  }
  const inline = (String(block).match(/<img[^>]+src=["']([^"']+)["']/i) || [])[1] || '';
  return safeLink(inline, base);
}
function parseFeed(xml, feed) {
  const blocks = [...String(xml || '').matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1\s*>/gi)].slice(0, MAX_ITEMS_PER_FEED);
  return blocks.map((match) => {
    const block = match[2];
    const title = tag(block, 'title').slice(0, 300);
    const description = (tag(block, 'description') || tag(block, 'summary') || tag(block, 'content')).slice(0, 4000);
    const imageUrl = imageFromFeed(block, feed.url);
    const rawLink = tag(block, 'link') || (block.match(/<link[^>]*href=["']([^"']+)["']/i) || [])[1] || '';
    const link = safeLink(rawLink, feed.url);
    const rawDate = tag(block, 'pubDate') || tag(block, 'published') || tag(block, 'updated') || tag(block, 'date');
    const parsedDate = rawDate ? new Date(rawDate) : null;
    if (!title || !link) return null;
    return {
      title, description, imageUrl, link, sourceName: feed.name, sourceUrl: feed.url,
      region: feed.region, language: feed.language,
      publishedAt: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null,
    };
  }).filter(Boolean);
}
function keyFor(item) {
  return crypto.createHash('sha256').update(item.link.toLowerCase()).digest('hex');
}

// Feed ingestion approves a lead for AI research, not for publication. Preserve
// an editor's active review and any explicit rejection on later feed refreshes.
function shouldAutoApproveLead(existingStatus) {
  return !['rejected', 'reviewing'].includes(String(existingStatus || '').toLowerCase());
}
async function readFeed(feed) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FEED_TIMEOUT_MS);
  try {
    const response = await fetch(feed.url, {
      signal: controller.signal,
      redirect: 'error',
      headers: { accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml', 'user-agent': 'RADAR-Newsroom/1.0' },
    });
    if (!response.ok) throw new Error('HTTP_' + response.status);
    const xml = await response.text();
    if (xml.length > 2_000_000) throw new Error('FEED_TOO_LARGE');
    return { feed: feed.name, items: parseFeed(xml, feed), ok: true };
  } catch (error) {
    return { feed: feed.name, items: [], ok: false, error: error.name === 'AbortError' ? 'TIMEOUT' : String(error.message || 'FEED_ERROR').slice(0, 80) };
  } finally { clearTimeout(timer); }
}

function worldApiItem(article) {
  if (!article || typeof article.title !== 'string' || typeof article.url !== 'string') return null;
  const link = safeLink(article.url);
  if (!link) return null;
  let source;
  try { source = new URL(link); } catch { return null; }
  const published = article.publish_date ? new Date(article.publish_date.replace(' ', 'T') + 'Z') : null;
  const sourceName = String(article.source_name || article.source || source.hostname.replace(/^www\./, '')).slice(0, 120);
  return {
    title: article.title.trim().slice(0, 300),
    description: String(article.summary || article.description || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 4000),
    // World News API supplies the publisher article text. Retain it separately
    // from the short feed description so Auto Manage can research a story even
    // when a publisher blocks crawler-style HTML extraction.
    sourceContent: String(article.text || article.content || article.full_text || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 30000),
    sourceWordCount: String(article.text || article.content || article.full_text || '').trim().split(/\s+/).filter(Boolean).length,
    extractionStatus: String(article.text || article.content || article.full_text || '').trim().length >= 500 ? 'extracted' : 'pending',
    sourceAuthor: String((Array.isArray(article.authors) ? article.authors.join(', ') : article.author) || '').slice(0, 200),
    sourcePublishedAt: String(article.publish_date || ''),
    imageUrl: safeLink(String(article.image || article.image_url || ''), link),
    link,
    sourceName,
    sourceUrl: source.origin,
    region: String(article.source_country || 'WORLD').toUpperCase().slice(0, 12),
    language: String(article.language || env.WORLD_NEWS_API_LANGUAGE || 'en').toLowerCase().slice(0, 12),
    publishedAt: published && !Number.isNaN(published.getTime()) ? published : null,
  };
}

async function autoApproveEnabled() {
  const setting = await PlatformSetting.findOne({ key: 'globalNewsAutoApprove' }).lean();
  // Preserve the current newsroom behaviour for existing installations until an admin switches it off.
  return setting?.value !== false;
}

async function setAutoApproveEnabled(enabled) {
  await PlatformSetting.findOneAndUpdate(
    { key: 'globalNewsAutoApprove' },
    { $set: { key: 'globalNewsAutoApprove', value: enabled === true, description: 'Automatically approve fetched Global News leads for RADAR AI research, never for direct publication.' } },
    { upsert: true, new: true }
  );
  // Enabling the switch also releases the current unreviewed backlog into the
  // AI research queue. It never publishes an article and never changes rejections.
  if (enabled === true) {
    await GlobalNewsItem.updateMany(
      { sourceDesk: 'global-news', reviewStatus: 'unreviewed', fetchedAt: { $gte: new Date(Date.now() - MAX_AGE_DAYS * 86400000) } },
      { $set: {
        reviewStatus: 'verified',
        reviewedBy: null,
        reviewedAt: new Date(),
        editorNote: 'Automatically approved for RADAR AI research. This is not approval to publish an article; source, accuracy, editorial and media checks still apply.',
      } }
    );
  }
  return enabled === true;
}

async function saveItems(items) {
  const autoApprove = await autoApproveEnabled();
  let saved = 0;
  let processed = 0;
  let commonsLookups = 0;
  for (const original of items) {
    const item = { ...original };
    if (!item.title || !item.link) continue;
    const publishedAt = item.publishedAt ? new Date(item.publishedAt) : null;
    if (publishedAt && !Number.isNaN(publishedAt.getTime()) &&
        publishedAt < new Date(Date.now() - MAX_AGE_DAYS * 86400000)) continue;
    const dedupeKey = keyFor(item);
    // Read the existing moderation state once. New fetched leads are auto-approved
    // for AI research, but a deliberate rejection or an editor's active review is
    // never overwritten by the background feed refresh.
    const existing = await GlobalNewsItem.findOne({ dedupeKey })
      .select('imageUrl reviewStatus').lean();

    // Add Commons imagery to a bounded number of image-less leads per refresh.
    if (!item.imageUrl && commonsLookups < 12) {
      if (!existing?.imageUrl) {
        commonsLookups += 1;
        try {
          const photo = (await aiPhotoService.search(item.title, { limit: 1 })).photos?.[0];
          if (photo?.url) {
            item.imageUrl = photo.url;
            item.imageCredit = photo.credit || 'Wikimedia Commons contributor';
            item.imageSourceUrl = photo.pageUrl || photo.originalUrl || '';
            item.imageCaption = 'Illustrative image related to: ' + item.title;
            item.imageProvider = 'Wikimedia Commons';
          }
        } catch (error) {
          console.warn('[global-news] Commons fallback image unavailable:', error?.message || error);
        }
      }
    }
    try {
      const refreshFields = { sourceDesk: 'global-news' };
      if (autoApprove && shouldAutoApproveLead(existing?.reviewStatus)) {
        refreshFields.reviewStatus = 'verified';
        refreshFields.reviewedBy = null;
        refreshFields.reviewedAt = new Date();
        refreshFields.editorNote = 'Automatically approved for RADAR AI research when fetched. This is not approval to publish an article; source, accuracy, editorial and media checks still apply.';
      }
      if (item.description) refreshFields.description = item.description;
      if (item.sourceContent && String(item.sourceContent).trim().length >= 500) {
        refreshFields.sourceContent = String(item.sourceContent).slice(0, 30000);
        refreshFields.extractionStatus = 'extracted';
        refreshFields.sourceWordCount = Number(item.sourceWordCount) || String(item.sourceContent).trim().split(/\\s+/).length;
        if (item.sourceAuthor) refreshFields.sourceAuthor = item.sourceAuthor;
        if (item.sourcePublishedAt) refreshFields.sourcePublishedAt = item.sourcePublishedAt;
      }
      if (item.imageUrl) refreshFields.imageUrl = item.imageUrl;
      if (item.imageCredit) refreshFields.imageCredit = item.imageCredit;
      if (item.imageSourceUrl) refreshFields.imageSourceUrl = item.imageSourceUrl;
      if (item.imageCaption) refreshFields.imageCaption = item.imageCaption;
      if (item.imageProvider) refreshFields.imageProvider = item.imageProvider;
      // A path cannot be updated by both $set and $setOnInsert in one Mongo
      // operation. Existing records receive refresh fields; inserts receive the
      // remaining source metadata, with no overlapping update paths.
      const insertFields = { ...item, sourceDesk: 'global-news' };
      Object.keys(refreshFields).forEach((field) => delete insertFields[field]);
      const outcome = await GlobalNewsItem.updateOne(
        { dedupeKey },
        {
          $set: refreshFields,
          $setOnInsert: {
            ...insertFields,
            dedupeKey,
            reviewStatus: autoApprove ? 'verified' : 'unreviewed',
            reviewedBy: null,
            ...(autoApprove ? { reviewedAt: new Date(), editorNote: 'Automatically approved for RADAR AI research when fetched. This is not approval to publish an article; source, accuracy, editorial and media checks still apply.' } : {}),
            fetchedAt: new Date(),
          },
        },
        { upsert: true, setDefaultsOnInsert: false },
      );
      saved += Number(outcome.upsertedCount || 0);
      processed += 1;
    } catch (error) {
      if (error.code !== 11000) throw error;
    }
  }
  return { saved, processed };
}

async function readWorldNewsApi() {
  if (!env.WORLD_NEWS_API_KEY) return { configured: false, skipped: true, fetched: 0, saved: 0, reason: 'WORLD_NEWS_API_KEY is not configured.' };

  const now = new Date();
  const state = await GlobalNewsSyncState.findById('world-news-api').lean();
  if (state?.nextAllowedAt && new Date(state.nextAllowedAt) > now) {
    return {
      configured: true, skipped: true, fetched: 0, saved: 0,
      nextAllowedAt: state.nextAllowedAt,
      quotaLeft: state.quotaLeft || null,
      reason: 'World News API refresh is being rate-limited to protect the daily quota.',
    };
  }

  const intervalMs = env.WORLD_NEWS_API_REFRESH_MINUTES * 60000;
  if (state?.lastAttemptAt && now - new Date(state.lastAttemptAt) < intervalMs) {
    return {
      configured: true, skipped: true, fetched: 0, saved: 0,
      nextAllowedAt: new Date(new Date(state.lastAttemptAt).getTime() + intervalMs),
      quotaLeft: state.quotaLeft || null,
      reason: 'The previous World News API refresh is still within its quota-safe interval.',
    };
  }

  // Claim the refresh window in MongoDB before making the request. The scheduler's
  // distributed lock is the primary guard; this persisted timestamp also protects
  // against restarts and accidental manual refreshes.
  await GlobalNewsSyncState.findByIdAndUpdate('world-news-api', {
    $set: { lastAttemptAt: now, nextAllowedAt: new Date(now.getTime() + intervalMs), lastError: '' },
    $setOnInsert: { _id: 'world-news-api' },
  }, { upsert: true, new: true });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.WORLD_NEWS_API_TIMEOUT_MS);
  try {
    const params = new URLSearchParams({
      language: env.WORLD_NEWS_API_LANGUAGE || 'en',
      categories: 'politics,business,technology,science,health,sports,entertainment,education,environment',
      sort: 'publish-time',
      'sort-direction': 'DESC',
      number: String(env.WORLD_NEWS_API_NUMBER),
    });
    const response = await fetch(API_URL + '?' + params.toString(), {
      method: 'GET',
      headers: { 'x-api-key': env.WORLD_NEWS_API_KEY, accept: 'application/json', 'user-agent': 'RADAR-Newsroom/1.0' },
      signal: controller.signal,
    });
    const quota = {
      quotaRequest: response.headers.get('x-api-quota-request') || '',
      quotaUsed: response.headers.get('x-api-quota-used') || '',
      quotaLeft: response.headers.get('x-api-quota-left') || '',
    };
    if (!response.ok) {
      const errorCode = response.status === 402 ? 'DAILY_QUOTA_EXHAUSTED'
        : response.status === 401 ? 'API_KEY_UNAUTHORIZED'
          : response.status === 429 ? 'API_RATE_LIMITED' : 'HTTP_' + response.status;
      const retryAt = response.status === 402
        ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1))
        : new Date(Date.now() + (response.status === 429 ? 60 : 15) * 60000);
      await GlobalNewsSyncState.findByIdAndUpdate('world-news-api', {
        $set: { ...quota, lastError: errorCode, nextAllowedAt: retryAt },
      });
      return { configured: true, ok: false, fetched: 0, saved: 0, error: errorCode, quotaLeft: quota.quotaLeft || null, nextAllowedAt: retryAt };
    }
    const payload = await response.json();
    const items = (Array.isArray(payload.news) ? payload.news : []).map(worldApiItem).filter(Boolean);
    const result = await saveItems(items);
    await GlobalNewsSyncState.findByIdAndUpdate('world-news-api', {
      $set: { ...quota, lastSuccessAt: new Date(), lastError: '', nextAllowedAt: new Date(Date.now() + intervalMs) },
    });
    return {
      configured: true, ok: true, fetched: items.length, saved: result.saved,
      available: Number(payload.available || 0),
      quotaRequest: quota.quotaRequest || null,
      quotaUsed: quota.quotaUsed || null,
      quotaLeft: quota.quotaLeft || null,
    };
  } catch (error) {
    const reason = error.name === 'AbortError' ? 'TIMEOUT' : String(error.message || 'API_ERROR').slice(0, 120);
    await GlobalNewsSyncState.findByIdAndUpdate('world-news-api', { $set: { lastError: reason } });
    return { configured: true, ok: false, fetched: 0, saved: 0, error: reason };
  } finally { clearTimeout(timer); }
}

/**
 * Search World News API for additional independent coverage of a specific
 * topic. This is the recovery path when configured RSS feeds only expose one
 * publisher or the publisher blocks safe HTML extraction. Results are saved
 * into the same Global News collection and retain publisher URLs and full text.
 * A per-topic six-hour lease prevents Auto Manage from spending API quota on
 * the same subject every fifteen-minute scheduler pass.
 */
async function searchTopic(topic, { number = 8 } = {}) {
  const rawTopic = String(topic || '').trim().slice(0, 300);
  const stopWords = new Set(['about','after','amid','among','around','before','being','could','from','have','into','more','over','says','that','their','there','these','they','this','today','with','will','what','when','where','which','while','report','reports','update','updates','news','latest']);
  // World News API treats spaces as AND. A full headline can therefore be
  // impossibly restrictive; use up to three distinctive terms and let the
  // publisher-title relevance check below reject unrelated results.
  const terms = [...new Set((rawTopic.toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter(word => !stopWords.has(word)))].slice(0, 2);
  const query = terms.join(' ').slice(0, 100);
  if (query.length < 3) return { ok: false, items: [], reason: 'Topic query is too short after removing common words.' };
  if (!env.WORLD_NEWS_API_KEY) return { ok: false, items: [], reason: 'WORLD_NEWS_API_KEY is not configured.' };

  const key = 'auto-topic-' + crypto.createHash('sha256').update(query.toLowerCase()).digest('hex').slice(0, 32);
  const now = new Date();
  const state = await GlobalNewsSyncState.findById(key).lean();
  if (state?.nextAllowedAt && new Date(state.nextAllowedAt) > now) {
    return { ok: false, skipped: true, items: [], reason: 'This topic was searched recently; its six-hour quota cooldown is active.' };
  }
  // World News API's free allowance is shared with the hourly Global News
  // refresh. Reserve at most 24 additional topic searches per UTC day by default (configurable up to 60) so
  // autonomous category research cannot burn the entire newsroom quota.
  const dailyKey = 'radar-auto-topic-search-daily';
  const dayKey = now.toISOString().slice(0, 10);
  const dailyState = await GlobalNewsSyncState.findById(dailyKey).lean();
  if (dailyState?.dayKey !== dayKey) {
    await GlobalNewsSyncState.findByIdAndUpdate(dailyKey, {
      $set: { dayKey, searchesToday: 0 },
      $setOnInsert: { _id: dailyKey },
    }, { upsert: true, new: true });
  }
  const reservation = await GlobalNewsSyncState.findOneAndUpdate(
    { _id: dailyKey, dayKey, searchesToday: { $lt: Math.max(18, Math.min(60, Number(process.env.RADAR_AUTO_TOPIC_SEARCH_DAILY_LIMIT) || 24)) } },
    { $inc: { searchesToday: 1 } },
    { new: true }
  ).lean();
  if (!reservation) {
    return { ok: false, skipped: true, items: [], reason: 'Daily Auto Manage topic-search budget reached. The normal feed refresh remains active.' };
  }

  const nextAllowedAt = new Date(now.getTime() + 6 * 60 * 60 * 1000);
  await GlobalNewsSyncState.findByIdAndUpdate(key, {
    $set: { lastAttemptAt: now, nextAllowedAt, lastError: '' },
    $setOnInsert: { _id: key },
  }, { upsert: true, new: true });

  const params = new URLSearchParams({
    text: query,
    language: env.WORLD_NEWS_API_LANGUAGE || 'en',
    'earliest-publish-date': new Date(now.getTime() - 7 * 86400000).toISOString().slice(0, 10),
    'text-match-indexes': 'title,content',
    sort: 'publish-time',
    'sort-direction': 'DESC',
    number: String(Math.max(1, Math.min(12, Number(number) || 8))),
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.WORLD_NEWS_API_TIMEOUT_MS);
  try {
    const response = await fetch(API_URL + '?' + params.toString(), {
      headers: { 'x-api-key': env.WORLD_NEWS_API_KEY, accept: 'application/json', 'user-agent': 'RADAR-Newsroom/1.0' },
      signal: controller.signal,
    });
    const quota = {
      quotaRequest: response.headers.get('x-api-quota-request') || '',
      quotaUsed: response.headers.get('x-api-quota-used') || '',
      quotaLeft: response.headers.get('x-api-quota-left') || '',
    };
    if (!response.ok) {
      const reason = response.status === 402 ? 'DAILY_QUOTA_EXHAUSTED'
        : response.status === 401 ? 'API_KEY_UNAUTHORIZED'
          : response.status === 429 ? 'API_RATE_LIMITED' : 'HTTP_' + response.status;
      const retryAt = response.status === 402
        ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1))
        : new Date(Date.now() + (response.status === 429 ? 60 : 30) * 60000);
      await GlobalNewsSyncState.findByIdAndUpdate(key, { $set: { ...quota, lastError: reason, nextAllowedAt: retryAt } });
      return { ok: false, items: [], reason, quotaLeft: quota.quotaLeft || null };
    }
    const payload = await response.json();
    const items = (Array.isArray(payload.news) ? payload.news : []).map(worldApiItem).filter(Boolean);
    await saveItems(items);
    await GlobalNewsSyncState.findByIdAndUpdate(key, {
      $set: { ...quota, lastSuccessAt: new Date(), lastError: '', nextAllowedAt },
    });
    return { ok: true, query, items, fetched: items.length, quotaLeft: quota.quotaLeft || null };
  } catch (error) {
    const reason = error.name === 'AbortError' ? 'TIMEOUT' : String(error.message || 'API_ERROR').slice(0, 120);
    await GlobalNewsSyncState.findByIdAndUpdate(key, { $set: { lastError: reason, nextAllowedAt: new Date(Date.now() + 30 * 60000) } });
    return { ok: false, items: [], reason };
  } finally {
    clearTimeout(timer);
  }
}

async function refresh() {
  const feeds = configuredFeeds();
  const results = [];
  for (let i = 0; i < feeds.length; i += 5) {
    results.push(...await Promise.all(feeds.slice(i, i + 5).map(readFeed)));
  }

  const rssItems = results.flatMap((result) => result.items);
  const rssSaved = await saveItems(rssItems);
  const api = await readWorldNewsApi();
  const autoApprove = await autoApproveEnabled();
  // Only move the existing backlog into the AI research queue while the switch is on.
  const backlogApproval = autoApprove ? await GlobalNewsItem.updateMany(
    { sourceDesk: 'global-news', reviewStatus: 'unreviewed', fetchedAt: { $gte: new Date(Date.now() - MAX_AGE_DAYS * 86400000) } },
    { $set: {
      reviewStatus: 'verified',
      reviewedBy: null,
      reviewedAt: new Date(),
      editorNote: 'Automatically approved for RADAR AI research. This is not approval to publish an article; source, accuracy, editorial and media checks still apply.',
    } },
  ) : { modifiedCount: 0 };

  await GlobalNewsItem.deleteMany({
    fetchedAt: { $lt: new Date(Date.now() - MAX_AGE_DAYS * 86400000) },
    reviewStatus: { $in: ['unreviewed', 'rejected'] },
  });

  return {
    configured: feeds.length,
    fetched: rssItems.length + Number(api.fetched || 0),
    saved: rssSaved.saved + Number(api.saved || 0),
    processed: rssSaved.processed,
    autoApprovedExisting: Number(backlogApproval.modifiedCount || 0),
    failed: results.filter((x) => !x.ok).length + (api.ok === false ? 1 : 0),
    feeds: results.map(({ feed, ok, error, items }) => ({ feed, ok, error: error || null, items: items.length })),
    worldNewsApi: api,
    message: !feeds.length && !api.configured
      ? 'Set WORLD_NEWS_API_KEY and/or WORLD_NEWS_FEEDS to enable international news ingestion.'
      : undefined,
  };
}

async function list({ page = 1, limit = 20, region = '', status = '', search = '', includeReviewStatus = false } = {}) {
  const safePage = Math.max(1, Math.min(Number(page) || 1, 500));
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 50));
  const filter = {};
  if (region && /^[A-Z]{2,12}$/i.test(region)) filter.region = region.toUpperCase();
  if (['unreviewed', 'reviewing', 'verified', 'rejected'].includes(status)) filter.reviewStatus = status;
  const term = String(search || '').trim().slice(0, 120);
  if (term) {
    const escaped = Array.from(term, (char) => '.^$*+?()[]{}|\\'.includes(char) ? String.fromCharCode(92) + char : char).join('');
    filter.$or = [
      { title: { $regex: escaped, $options: 'i' } },
      { description: { $regex: escaped, $options: 'i' } },
      { sourceName: { $regex: escaped, $options: 'i' } },
      { region: { $regex: escaped, $options: 'i' } },
    ];
  }
  const [items, total] = await Promise.all([
    GlobalNewsItem.find(filter).sort({ publishedAt: -1, fetchedAt: -1 }).skip((safePage - 1) * safeLimit).limit(safeLimit)
      .select('title description imageUrl imageCredit imageCaption imageSourceUrl imageProvider englishTitle englishDescription draftArticle link sourceName sourceUrl region language publishedAt fetchedAt reviewStatus').lean(),
    GlobalNewsItem.countDocuments(filter),
  ]);

  // The admin queue is English-first even when an RSS publisher files in
  // Georgian, Greek or another language. Translate only once and cache the
  // result; the original headline and source language remain available.
  if (includeReviewStatus && geminiService.isConfigured()) {
    const pendingTranslations = items.filter((item) => {
      const language = String(item.language || '').toLowerCase();
      const nonEnglishScript = /[^\x00-\x7F]/.test(String(item.title || ''));
      return !item.englishTitle && (nonEnglishScript || (language && language !== 'en' && !language.startsWith('en-')));
    });
    if (pendingTranslations.length) {
      try {
        const translated = await geminiService.translateGlobalLeadMetadata(pendingTranslations);
        const byId = new Map(translated.map((entry) => [entry.id, entry]));
        await Promise.all(pendingTranslations.map(async (item) => {
          const value = byId.get(String(item._id));
          if (!value?.title) return;
          item.englishTitle = value.title;
          item.englishDescription = value.description || '';
          await GlobalNewsItem.updateOne(
            { _id: item._id },
            { $set: { englishTitle: value.title, englishDescription: value.description || '', translatedAt: new Date() } }
          );
        }));
      } catch (error) {
        console.warn('[global-news] English headline translation unavailable:', error?.message || error);
      }
    }
  }
  return { items, page: safePage, limit: safeLimit, total, pages: Math.ceil(total / safeLimit) };
}
async function status() {
  const [total, unreviewed, verified, newest, apiState] = await Promise.all([
    GlobalNewsItem.countDocuments(),
    GlobalNewsItem.countDocuments({ sourceDesk: 'global-news', reviewStatus: 'unreviewed' }),
    GlobalNewsItem.countDocuments({ sourceDesk: 'global-news', reviewStatus: 'verified' }),
    GlobalNewsItem.findOne().sort({ fetchedAt: -1 }).select('fetchedAt').lean(),
    GlobalNewsSyncState.findById('world-news-api').lean(),
  ]);
  return {
    configuredFeeds: configuredFeeds().length,
    autoApproveEnabled: await autoApproveEnabled(),
    worldNewsApiConfigured: Boolean(env.WORLD_NEWS_API_KEY),
    worldNewsApiLastSuccessAt: apiState?.lastSuccessAt || null,
    worldNewsApiNextAllowedAt: apiState?.nextAllowedAt || null,
    worldNewsApiQuotaLeft: apiState?.quotaLeft || null,
    worldNewsApiLastError: apiState?.lastError || null,
    totalLeads: total, unreviewed, verified,
    lastFetchedAt: newest?.fetchedAt || null,
  };
}
module.exports = { configuredFeeds, parseFeed, refresh, list, status, worldApiItem, searchTopic, shouldAutoApproveLead, autoApproveEnabled, setAutoApproveEnabled };
