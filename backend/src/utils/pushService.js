const { webpush, configured } = require('../config/push');
const PushSubscription = require('../models/PushSubscription');
const WriterProfile = require('../models/WriterProfile');
const Follow = require('../models/Follow');
const User = require('../models/User');
const fcmPush = require('../services/fcmPushService');

const SKIPPED = { sent: 0, expired: 0, failed: 0, total: 0, skipped: true };

// A push endpoint that answers 404/410 is dead for good (the user uninstalled
// the app or revoked the permission), so it is dropped instead of retried.
function isExpired(statusCode) {
  return statusCode === 404 || statusCode === 410;
}

/**
 * What this particular device should be given.
 *
 * A phone that asked to be told quietly still gets the same story: the switch
 * takes the sound away, never the news. `group` is what lets an Android shelf
 * fold five new stories into one pile instead of five separate rows, and
 * `timestamp` is what makes them sort themselves in the order they happened
 * rather than the order the network delivered them.
 */
function withDeviceSettings(payload, subscription) {
  const sent = { ...payload };
  if (subscription && subscription.quiet) sent.silent = true;
  if (!sent.group) sent.group = 'radar-news';
  if (!sent.timestamp) sent.timestamp = Date.now();
  return sent;
}

async function sendBatch(subscriptions, payload) {
  if (!subscriptions.length) return { sent: 0, expired: 0, failed: 0, total: 0 };

  const results = await Promise.allSettled(subscriptions.map((subscription) => webpush.sendNotification(
    { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
    JSON.stringify(withDeviceSettings(payload, subscription)),
    { TTL: 60 * 60 * 12 }
  )));

  let sent = 0;
  let expired = 0;
  let failed = 0;
  const expiredEndpoints = [];

  results.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      sent += 1;
      return;
    }
    const error = result.reason;
    if (isExpired(error && error.statusCode)) {
      expired += 1;
      expiredEndpoints.push(subscriptions[index].endpoint);
    } else {
      failed += 1;
    }
  });

  if (expiredEndpoints.length) {
    await PushSubscription.deleteMany({ endpoint: { $in: expiredEndpoints } });
  }

  return { sent, expired, failed, total: subscriptions.length };
}

async function sendToAll(payload) {
  const [web, firebase] = await Promise.all([
    configured ? sendBatch(await PushSubscription.find().lean(), payload) : SKIPPED,
    fcmPush.configured() ? fcmPush.sendToAll(payload) : SKIPPED,
  ]);
  return {
    sent: web.sent + firebase.sent,
    expired: web.expired + firebase.expired,
    failed: web.failed + firebase.failed,
    total: web.total + firebase.total,
    providers: { webPush: web, firebase: firebase },
    skipped: !configured && !fcmPush.configured(),
  };
}

// Subscriptions carry the signing-in user, so followers can be addressed
// directly and every other install still gets the general alert.
async function followersOf(author) {
  const userId = author && author._id ? author._id : author;
  if (!userId) return new Set();
  const profile = await WriterProfile.findOne({ user: userId }).select('_id').lean();
  if (!profile) return new Set();
  const ids = await Follow.distinct('follower', { writer: profile._id });
  return new Set(ids.map(String));
}

async function notifyArticlePublished(article) {
  if (!configured && !fcmPush.configured()) return SKIPPED;

  const url = `/article/${article.slug}`;
  const tag = `article-${article._id}`;
  const summary = article.summary || 'Inkuru nshya yasohotse / A new story is out.';

  const [subscriptions, followerIds] = await Promise.all([
    configured ? PushSubscription.find().lean() : [],
    followersOf(article.author),
  ]);

  const authorId = article.author && article.author._id ? article.author._id : article.author;
  const authorDoc = article.author && article.author.fullName
    ? article.author
    : authorId
      ? await User.findById(authorId).select('fullName').lean()
      : null;
  const authorName = (authorDoc && authorDoc.fullName) || '';

  const isFollower = (subscription) => Boolean(subscription.user) && followerIds.has(String(subscription.user));
  const followed = subscriptions.filter(isFollower);
  const others = subscriptions.filter((subscription) => !isFollower(subscription));

  const payload = {
    title: article.title,
    body: summary,
    url,
    tag,
  };
  const [results, firebaseResult] = await Promise.all([
    Promise.all([sendBatch(followed, {
      title: article.title,
      body: authorName ? `${authorName}: ${summary}` : summary,
      url,
      tag
    }),
    sendBatch(others, { title: article.title, body: summary, url, tag })]),
    fcmPush.configured() ? fcmPush.sendToAll(payload) : Promise.resolve(SKIPPED),
  ]);

  const webResult = results.reduce(
    (total, part) => ({
      sent: total.sent + part.sent,
      expired: total.expired + part.expired,
      failed: total.failed + part.failed,
      total: total.total + part.total
    }),
    { sent: 0, expired: 0, failed: 0, total: 0 }
  );
  return {
    sent: webResult.sent + firebaseResult.sent,
    expired: webResult.expired + firebaseResult.expired,
    failed: webResult.failed + firebaseResult.failed,
    total: webResult.total + firebaseResult.total,
    providers: { webPush: webResult, firebase: firebaseResult },
  };
}

// Publishing must never fail because a push hop is slow or unreachable.
function publishNotification(article) {
  return notifyArticlePublished(article).catch((error) => {
    console.warn('push broadcast skipped:', error.message);
    return { sent: 0, failed: 0, error: error.message };
  });
}

module.exports = { sendToAll, notifyArticlePublished: publishNotification, followersOf, configured: configured || fcmPush.configured() };
