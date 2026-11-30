const express = require('express');
const FcmToken = require('../models/FcmToken');
const { optionalAuth } = require('../middleware/auth');
const { successResponse, errorResponse } = require('../utils/apiResponse');
const fcm = require('../services/fcmPushService');

const router = express.Router();

router.get('/status', (req, res) => successResponse(res, 200, 'Firebase messaging status', {
  configured: fcm.configured(),
  provider: 'firebase-cloud-messaging',
}));

router.post('/token', optionalAuth, async (req, res, next) => {
  try {
    const token = String(req.body?.token || '').trim();
    if (token.length < 80 || token.length > 4096) return errorResponse(res, 400, 'A valid Firebase registration token is required.');
    const owner = req.user?._id ? { user: req.user._id } : {};
    await FcmToken.updateOne(
      { token },
      { $set: { ...owner, ...(typeof req.body?.quiet === 'boolean' ? { quiet: req.body.quiet } : {}) }, $setOnInsert: { quiet: true } },
      { upsert: true },
    );
    return successResponse(res, 201, 'This device is registered for RADAR Firebase notifications.');
  } catch (error) { next(error); }
});

router.post('/quiet', async (req, res, next) => {
  try {
    const token = String(req.body?.token || '').trim();
    if (!token) return errorResponse(res, 400, 'token is required');
    const result = await FcmToken.updateOne({ token }, { $set: { quiet: req.body?.quiet === true } });
    if (!result.matchedCount) return errorResponse(res, 404, 'This device is not registered for Firebase notifications.');
    return successResponse(res, 200, 'Notification preference saved.');
  } catch (error) { next(error); }
});

router.post('/remove', async (req, res, next) => {
  try {
    const token = String(req.body?.token || '').trim();
    if (!token) return errorResponse(res, 400, 'token is required');
    await FcmToken.deleteOne({ token });
    return successResponse(res, 200, 'Firebase notifications disabled on this device.');
  } catch (error) { next(error); }
});

module.exports = router;
