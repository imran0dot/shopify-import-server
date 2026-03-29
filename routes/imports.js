const express = require('express');
const { verifyShopifySession } = require('../middleware/auth');
const ImportHistory = require('../models/ImportHistory');
const Store = require('../models/Store');
const ShopifyService = require('../services/shopify');
const AIService = require('../services/ai');
const aliexpressService = require('../services/aliexpress');
const alibabaService = require('../services/alibaba');
const temuService = require('../services/temu');

const router = express.Router();

function _getService(source) {
  switch (source) {
    case 'aliexpress': return aliexpressService;
    case 'alibaba': return alibabaService;
    case 'temu': return temuService;
    default: throw new Error(`Unknown source: ${source}`);
  }
}

// Start a new import (synchronous - no Redis needed)
router.post('/', verifyShopifySession, async (req, res) => {
  const { source, sourceUrl, keyword, title, useAI = true, customPrompt = '' } = req.body;
  const shopDomain = req.shopDomain;

  if (!source) {
    return res.status(400).json({ error: 'Source is required (aliexpress, alibaba, temu)' });
  }

  if (!sourceUrl && !keyword) {
    return res.status(400).json({ error: 'Either sourceUrl or keyword is required' });
  }

  try {
    const store = await Store.findOne({ shopDomain });
    if (!store) return res.status(404).json({ error: 'Store not found' });

    // Create import record
    const importRecord = await ImportHistory.create({
      shopDomain,
      source,
      sourceUrl,
      title: title || 'Importing...',
      status: 'processing',
      customPrompt: customPrompt || undefined,
    });

    // Step 1: Scrape product
    let productData;
    const service = _getService(source);

    if (sourceUrl) {
      productData = await service.getProductByUrl(sourceUrl);
    } else if (keyword) {
      const results = await service.searchByKeyword(keyword);
      if (results.length === 0) throw new Error('No products found');
      productData = results[0];
    }

    await ImportHistory.findByIdAndUpdate(importRecord._id, {
      title: productData.title,
      description: productData.description,
      images: productData.images,
      price: productData.price,
      variants: productData.variants,
    });

    // Step 2: AI Rewrite (if enabled)
    const aiSettings = store.aiSettings;
    const shouldUseAI = useAI && aiSettings?.provider && aiSettings?.apiKey;

    if (shouldUseAI) {
      try {
        const ai = new AIService(aiSettings.provider, aiSettings.apiKey, aiSettings.model);
        let aiContent;

        if (customPrompt) {
          const customResult = await ai.customGenerate(customPrompt, {
            title: productData.title,
            description: productData.description,
            price: productData.price,
            source: productData.source,
          });
          try {
            aiContent = JSON.parse(customResult.match(/\{[\s\S]*\}/)?.[0] || '{}');
          } catch { aiContent = { description: customResult }; }
        } else {
          aiContent = await ai.generateFullContent({
            title: productData.title,
            description: productData.description,
            price: productData.price,
            source: productData.source,
            variants: productData.variants,
          });
        }

        if (aiContent.title) productData.title = aiContent.title;
        if (aiContent.description) productData.description = aiContent.description;
        if (aiContent.tags) productData.tags = aiContent.tags;

        await ImportHistory.findByIdAndUpdate(importRecord._id, {
          title: productData.title,
          description: productData.description,
          aiRewritten: true,
          aiProvider: `${aiSettings.provider}/${aiSettings.model || 'default'}`,
        });
      } catch (aiErr) {
        console.error('AI rewrite failed:', aiErr.message);
      }
    }

    // Step 3: Publish to Shopify
    if (!store.accessToken || !store.accessToken.startsWith('shpat_')) {
      await ImportHistory.findByIdAndUpdate(importRecord._id, {
        status: 'failed',
        error: 'Invalid Shopify access token',
      });
      return res.status(400).json({ error: 'Invalid Shopify Admin API token' });
    }

    const shopifyService = new ShopifyService(store.shopDomain, store.accessToken);
    const shopifyProduct = await shopifyService.createProduct(productData);

    await ImportHistory.findByIdAndUpdate(importRecord._id, {
      status: 'completed',
      shopifyProductId: String(shopifyProduct.id),
      importedAt: new Date(),
    });

    res.status(201).json({
      import: importRecord,
      shopifyProduct: { id: shopifyProduct.id, title: shopifyProduct.title },
      message: shouldUseAI ? 'Import completed with AI rewrite' : 'Import completed',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Bulk import
router.post('/bulk', verifyShopifySession, async (req, res) => {
  const { products } = req.body;
  const shopDomain = req.shopDomain;

  if (!products || !Array.isArray(products) || products.length === 0) {
    return res.status(400).json({ error: 'Products array is required' });
  }

  try {
    const imports = [];
    for (const product of products) {
      const importRecord = await ImportHistory.create({
        shopDomain,
        source: product.source,
        sourceUrl: product.sourceUrl,
        title: product.title || 'Importing...',
        status: 'pending',
      });
      imports.push(importRecord);
    }

    res.status(201).json({
      imports,
      message: `${imports.length} imports queued`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get import history
router.get('/', verifyShopifySession, async (req, res) => {
  const { page = 1, limit = 20, status } = req.query;
  const query = { shopDomain: req.shopDomain };
  if (status) query.status = status;

  try {
    const imports = await ImportHistory.find(query)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit));

    const total = await ImportHistory.countDocuments(query);

    res.json({
      imports,
      total,
      page: parseInt(page),
      totalPages: Math.ceil(total / limit),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get single import
router.get('/:id', verifyShopifySession, async (req, res) => {
  try {
    const importRecord = await ImportHistory.findOne({
      _id: req.params.id,
      shopDomain: req.shopDomain,
    });

    if (!importRecord) {
      return res.status(404).json({ error: 'Import not found' });
    }

    res.json({ import: importRecord });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete import record
router.delete('/:id', verifyShopifySession, async (req, res) => {
  try {
    await ImportHistory.findOneAndDelete({
      _id: req.params.id,
      shopDomain: req.shopDomain,
    });

    res.json({ message: 'Import record deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
