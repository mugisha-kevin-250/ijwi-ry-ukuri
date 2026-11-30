const mongoose = require('mongoose');

const fcmTokenSchema = new mongoose.Schema({
  token: { type: String, required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  quiet: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now },
}, { timestamps: true });

fcmTokenSchema.index({ token: 1 }, { unique: true });
fcmTokenSchema.index({ user: 1 });

module.exports = mongoose.model('FcmToken', fcmTokenSchema);
