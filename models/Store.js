const mongoose = require('mongoose');

const aiSettingsSchema = new mongoose.Schema({
  provider: {
    type: String,
    enum: ['openai', 'anthropic', 'gemini', 'openrouter', ''],
    default: '',
  },
  apiKey: { type: String, default: '' },
  model: { type: String, default: '' },
  autoRewrite: { type: Boolean, default: false }, // auto-rewrite on import
  language: { type: String, default: 'en' },
}, { _id: false });

const storeSchema = new mongoose.Schema({
  shopDomain: { type: String, required: true, unique: true, index: true },
  accessToken: { type: String, required: true },
  installedAt: { type: Date, default: Date.now },
  isActive: { type: Boolean, default: true },
  aiSettings: { type: aiSettingsSchema, default: () => ({}) },
}, { timestamps: true });

module.exports = mongoose.model('Store', storeSchema);
