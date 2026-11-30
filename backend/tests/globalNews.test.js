const test = require('node:test');
const assert = require('node:assert/strict');
const { parseFeed, shouldAutoApproveLead } = require('../src/services/globalNewsService');

test('parses RSS headlines, dates and safe HTTPS links with publisher attribution', () => {
  const feed = { url: 'https://example.org/rss.xml', name: 'Example News', region: 'GB', language: 'en' };
  const items = parseFeed('<rss><channel><item><title><![CDATA[World &amp; Africa]]></title><link>https://example.org/story</link><pubDate>Tue, 24 Nov 2026 10:00:00 GMT</pubDate></item></channel></rss>', feed);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'World & Africa');
  assert.equal(items[0].sourceName, 'Example News');
  assert.equal(items[0].region, 'GB');
  assert.ok(items[0].publishedAt instanceof Date);
});

test('rejects insecure and malformed links', () => {
  const feed = { url: 'https://example.org/rss.xml', name: 'Example', region: 'WORLD', language: 'en' };
  const items = parseFeed('<rss><item><title>Bad link</title><link>javascript:alert(1)</link></item><item><title>Good</title><link>https://example.org/good</link></item></rss>', feed);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'Good');
});


test('fetched Global News leads are approved for AI research without overriding a rejection or active review', () => {
  assert.equal(shouldAutoApproveLead(undefined), true, 'new leads are approved');
  assert.equal(shouldAutoApproveLead('unreviewed'), true, 'previously unreviewed leads are approved on refresh');
  assert.equal(shouldAutoApproveLead('verified'), true, 'verified leads remain eligible for AI research');
  assert.equal(shouldAutoApproveLead('rejected'), false, 'an editor rejection is respected');
  assert.equal(shouldAutoApproveLead('reviewing'), false, 'an active editor review is not interrupted');
});


const { buildLeadUpsertUpdate } = require('../src/services/globalNewsService');

test('Global News upsert never updates reviewStatus in both Mongo operators', () => {
  const update = buildLeadUpsertUpdate({
    title: 'World headline',
    link: 'https://example.org/story',
    sourceName: 'Example',
    sourceUrl: 'https://example.org',
    description: 'A short description',
  }, { autoApprove: true, existingStatus: 'unreviewed', now: new Date('2026-11-30T00:00:00Z') });
  const setPaths = Object.keys(update.$set);
  const insertPaths = Object.keys(update.$setOnInsert);
  assert.equal(setPaths.includes('reviewStatus'), true);
  assert.equal(insertPaths.includes('reviewStatus'), false);
  assert.equal(setPaths.some((path) => insertPaths.includes(path)), false);
});

test('Global News upsert preserves rejected status and initializes new lead status', () => {
  const rejected = buildLeadUpsertUpdate({ title: 'Rejected', link: 'https://example.org/r' }, {
    autoApprove: true, existingStatus: 'rejected',
  });
  assert.equal(rejected.$set.reviewStatus, undefined);
  assert.equal(rejected.$setOnInsert.reviewStatus, 'verified');

  const manual = buildLeadUpsertUpdate({ title: 'Manual', link: 'https://example.org/m' }, {
    autoApprove: false, existingStatus: undefined,
  });
  assert.equal(manual.$set.reviewStatus, undefined);
  assert.equal(manual.$setOnInsert.reviewStatus, 'unreviewed');
});
