const mongoose = require('mongoose');

const variantSchema = new mongoose.Schema({
  name: String,
  value: String,
  price: Number,
  sku: String,
  image: String,
});

const importHistorySchema = new mongoose.Schema({
  shopDomain: { type: String, required: true, index: true },
  source: { type: String, enum: ['aliexpress', 'alibaba', 'temu'], required: true },
  sourceUrl: { type: String },
  sourceProductId: { type: String },
  title: { type: String, required: true },
  description: { type: String },
  images: [String],
  price: { type: Number },
  compareAtPrice: { type: Number },
  variants: [variantSchema],
  shopifyProductId: { type: String },
  status: {
    type: String,
    enum: ['pending', 'processing', 'completed', 'failed'],
    default: 'pending',
  },
  error: { type: String },
  jobId: { type: String },
  importedAt: { type: Date },

  // AI Content Generation fields
  aiRewritten: { type: Boolean, default: false },
  aiProvider: { type: String },       // e.g. "openai/gpt-4o", "openrouter/claude-sonnet"
  aiError: { type: String },
  customPrompt: { type: String },     // user's custom AI prompt used

  // Raw scraped data (supplier info, MOQ, specs, etc.)
  rawScrapedData: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { timestamps: true });

importHistorySchema.index({ shopDomain: 1, createdAt: -1 });

module.exports = mongoose.model('ImportHistory', importHistorySchema);
