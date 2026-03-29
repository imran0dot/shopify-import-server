const mongoose = require('mongoose');

const promptSchema = new mongoose.Schema({
  shopDomain: { type: String, required: true, index: true },
  name: { type: String, required: true }, // e.g., "Professional", "Casual", "Luxury"
  description: { type: String },

  // Title generation instruction
  titlePrompt: {
    type: String,
    default: 'Create an SEO-optimized product title under 70 characters',
  },

  // Short description (1-2 sentences)
  shortDescriptionPrompt: {
    type: String,
    default: 'Write a compelling 1-2 sentence product summary',
  },

  // Long description (full HTML)
  longDescriptionPrompt: {
    type: String,
    default: `Write a detailed product description in HTML format with:
- Intro paragraph
- 3-5 key features as bullet points
- Benefits section
- Call-to-action
Keep it 150-300 words. Use <h3>, <p>, <ul>, <li>, <strong> tags.`,
  },

  // Tags generation instruction
  tagsPrompt: {
    type: String,
    default: 'Generate 5-8 relevant product tags, comma-separated, lowercase',
  },

  // Meta title instruction
  metaTitlePrompt: {
    type: String,
    default: 'Create an SEO meta title under 60 characters',
  },

  // Meta description instruction
  metaDescriptionPrompt: {
    type: String,
    default: 'Write an SEO meta description under 155 characters',
  },

  // Tone/style (for AI context)
  tone: {
    type: String,
    enum: ['professional', 'casual', 'luxury', 'budget-friendly', 'technical', 'friendly', 'custom'],
    default: 'professional',
  },

  // Language
  language: { type: String, default: 'en' },

  // Is this the default template
  isDefault: { type: Boolean, default: false },

  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

promptSchema.index({ shopDomain: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('Prompt', promptSchema);
