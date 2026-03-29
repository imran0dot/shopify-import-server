const express = require('express');
const { verifyShopifySession } = require('../middleware/auth');
const AIService = require('../services/ai');
const Store = require('../models/Store');

const router = express.Router();

// Get available AI providers and models
router.get('/providers', (_req, res) => {
  res.json({ providers: AIService.getProviders() });
});

// Get store's AI settings
router.get('/settings', verifyShopifySession, async (req, res) => {
  const store = req.store;
  res.json({
    aiSettings: {
      provider: store.aiSettings?.provider || '',
      model: store.aiSettings?.model || '',
      autoRewrite: store.aiSettings?.autoRewrite || false,
      language: store.aiSettings?.language || 'en',
      hasApiKey: !!store.aiSettings?.apiKey,
    },
  });
});

// Save AI settings for store
router.put('/settings', verifyShopifySession, async (req, res) => {
  const { provider, apiKey, model, autoRewrite, language } = req.body;

  try {
    const updateData = {
      'aiSettings.provider': provider || '',
      'aiSettings.model': model || '',
      'aiSettings.autoRewrite': autoRewrite || false,
      'aiSettings.language': language || 'en',
    };

    // Only update API key if provided (don't clear existing key if omitted)
    if (apiKey !== undefined && apiKey !== '') {
      updateData['aiSettings.apiKey'] = apiKey;
    }

    await Store.findByIdAndUpdate(req.store._id, { $set: updateData });

    res.json({ message: 'AI settings saved' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Test AI connection
router.post('/test', verifyShopifySession, async (req, res) => {
  const { provider, apiKey, model } = req.body;

  // Use provided values or fall back to stored settings
  const useProvider = provider || req.store.aiSettings?.provider;
  const useKey = apiKey || req.store.aiSettings?.apiKey;
  const useModel = model || req.store.aiSettings?.model;

  if (!useProvider || !useKey) {
    return res.status(400).json({ error: 'Provider and API key are required' });
  }

  try {
    const ai = new AIService(useProvider, useKey, useModel);
    const result = await ai.generateTitle('Wireless Bluetooth Earbuds Noise Cancelling');
    res.json({ success: true, sample: result });
  } catch (err) {
    const errorMsg = err.response?.data?.error?.message || err.message;
    res.status(400).json({ success: false, error: `AI test failed: ${errorMsg}` });
  }
});

// Generate product title
router.post('/generate/title', verifyShopifySession, async (req, res) => {
  const { title, keywords } = req.body;

  const ai = _getAIService(req);
  if (!ai) return res.status(400).json({ error: 'AI not configured. Go to Settings > AI Configuration.' });

  try {
    const result = await ai.generateTitle(title, keywords || []);
    res.json({ title: result });
  } catch (err) {
    res.status(500).json({ error: _formatError(err) });
  }
});

// Generate product description
router.post('/generate/description', verifyShopifySession, async (req, res) => {
  const { title, description, price, source, variants } = req.body;

  const ai = _getAIService(req);
  if (!ai) return res.status(400).json({ error: 'AI not configured. Go to Settings > AI Configuration.' });

  try {
    const result = await ai.generateDescription({ title, description, price, source, variants });
    res.json({ description: result });
  } catch (err) {
    res.status(500).json({ error: _formatError(err) });
  }
});

// Generate tags
router.post('/generate/tags', verifyShopifySession, async (req, res) => {
  const { title, description, productType } = req.body;

  const ai = _getAIService(req);
  if (!ai) return res.status(400).json({ error: 'AI not configured. Go to Settings > AI Configuration.' });

  try {
    const result = await ai.generateTags({ title, description, productType });
    res.json({ tags: result });
  } catch (err) {
    res.status(500).json({ error: _formatError(err) });
  }
});

// Generate full content (title + description + tags + meta)
router.post('/generate/full', verifyShopifySession, async (req, res) => {
  const { title, description, price, source, variants } = req.body;

  const ai = _getAIService(req);
  if (!ai) return res.status(400).json({ error: 'AI not configured. Go to Settings > AI Configuration.' });

  try {
    const result = await ai.generateFullContent({ title, description, price, source, variants });
    res.json({ content: result });
  } catch (err) {
    res.status(500).json({ error: _formatError(err) });
  }
});

// Custom AI prompt
router.post('/generate/custom', verifyShopifySession, async (req, res) => {
  const { prompt, productInfo } = req.body;

  if (!prompt) return res.status(400).json({ error: 'Prompt is required' });

  const ai = _getAIService(req);
  if (!ai) return res.status(400).json({ error: 'AI not configured. Go to Settings > AI Configuration.' });

  try {
    const result = await ai.customGenerate(prompt, productInfo || {});
    res.json({ result });
  } catch (err) {
    res.status(500).json({ error: _formatError(err) });
  }
});

function _getAIService(req) {
  const settings = req.store.aiSettings;
  if (!settings?.provider || !settings?.apiKey) return null;
  return new AIService(settings.provider, settings.apiKey, settings.model);
}

function _formatError(err) {
  return err.response?.data?.error?.message || err.message || 'AI generation failed';
}

module.exports = router;
