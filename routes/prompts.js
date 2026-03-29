const express = require('express');
const { verifyShopifySession } = require('../middleware/auth');
const Prompt = require('../models/Prompt');

const router = express.Router();

// Get all prompts for store
router.get('/', verifyShopifySession, async (req, res) => {
  try {
    const prompts = await Prompt.find({ shopDomain: req.shopDomain }).sort('name');
    res.json({ prompts });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get single prompt
router.get('/:id', verifyShopifySession, async (req, res) => {
  try {
    const prompt = await Prompt.findOne({
      _id: req.params.id,
      shopDomain: req.shopDomain,
    });

    if (!prompt) {
      return res.status(404).json({ error: 'Prompt not found' });
    }

    res.json({ prompt });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create new prompt template
router.post('/', verifyShopifySession, async (req, res) => {
  const {
    name,
    description,
    titlePrompt,
    shortDescriptionPrompt,
    longDescriptionPrompt,
    tagsPrompt,
    metaTitlePrompt,
    metaDescriptionPrompt,
    tone,
    language,
  } = req.body;

  if (!name) {
    return res.status(400).json({ error: 'Prompt name is required' });
  }

  try {
    const prompt = await Prompt.create({
      shopDomain: req.shopDomain,
      name,
      description,
      titlePrompt,
      shortDescriptionPrompt,
      longDescriptionPrompt,
      tagsPrompt,
      metaTitlePrompt,
      metaDescriptionPrompt,
      tone,
      language,
    });

    res.status(201).json({ prompt });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Update prompt template
router.put('/:id', verifyShopifySession, async (req, res) => {
  try {
    const prompt = await Prompt.findOneAndUpdate(
      { _id: req.params.id, shopDomain: req.shopDomain },
      req.body,
      { new: true }
    );

    if (!prompt) {
      return res.status(404).json({ error: 'Prompt not found' });
    }

    res.json({ prompt });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete prompt
router.delete('/:id', verifyShopifySession, async (req, res) => {
  try {
    await Prompt.findOneAndDelete({
      _id: req.params.id,
      shopDomain: req.shopDomain,
    });

    res.json({ message: 'Prompt deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Initialize default prompts for new store
router.post('/init/defaults', verifyShopifySession, async (req, res) => {
  const defaults = [
    {
      name: 'Professional',
      description: 'Formal, business-focused descriptions',
      tone: 'professional',
    },
    {
      name: 'Casual',
      description: 'Friendly, conversational tone',
      tone: 'casual',
    },
    {
      name: 'Luxury',
      description: 'Premium, high-end product positioning',
      tone: 'luxury',
    },
    {
      name: 'Budget-Friendly',
      description: 'Value-focused, affordable messaging',
      tone: 'budget-friendly',
    },
  ];

  try {
    const created = [];
    for (const template of defaults) {
      const existing = await Prompt.findOne({
        shopDomain: req.shopDomain,
        name: template.name,
      });

      if (!existing) {
        const prompt = await Prompt.create({
          shopDomain: req.shopDomain,
          ...template,
        });
        created.push(prompt);
      }
    }

    res.json({ created, message: `${created.length} default prompts initialized` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
