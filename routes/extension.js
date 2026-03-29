const express = require('express');
const { verifyShopifySession } = require('../middleware/auth');
const ImportHistory = require('../models/ImportHistory');
const Store = require('../models/Store');
const ShopifyService = require('../services/shopify');
const AIService = require('../services/ai');
const Prompt = require('../models/Prompt');

const router = express.Router();

/**
 * Extension Health Check
 */
router.get('/health', verifyShopifySession, async (req, res) => {
  try {
    const store = await Store.findOne({ shopDomain: req.shopDomain });
    res.json({
      status: 'ok',
      shop: req.shopDomain,
      aiConfigured: !!(store?.aiSettings?.provider && store?.aiSettings?.apiKey),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Import product from extension (scraped data sent directly)
 * No need for Puppeteer - data comes from content script!
 */
router.post('/import', verifyShopifySession, async (req, res) => {
  const { product, useAI = true, customPrompt = '', selectedPromptId = '' } = req.body;
  const shopDomain = req.shopDomain;

  if (!product || !product.title) {
    return res.status(400).json({ error: 'Product data with title is required' });
  }

  try {
    const store = await Store.findOne({ shopDomain });
    if (!store) {
      return res.status(404).json({ error: 'Store not found' });
    }

    // Step 1: Create import record
    const importRecord = await ImportHistory.create({
      shopDomain,
      source: product.source || 'unknown',
      sourceUrl: product.url || '',
      title: product.title,
      description: product.description || '',
      images: product.images || [],
      price: product.price || 0,
      compareAtPrice: product.compareAtPrice || 0,
      variants: product.variants || [],
      rawScrapedData: product.rawData || {},
      status: 'processing',
    });

    // Step 2: AI Rewrite (if enabled)
    let productData = { ...product };
    const aiSettings = store.aiSettings;
    const shouldUseAI = useAI && aiSettings?.provider && aiSettings?.apiKey;

    if (shouldUseAI) {
      try {
        const ai = new AIService(aiSettings.provider, aiSettings.apiKey, aiSettings.model);

        let aiContent;
        let promptText = customPrompt;

        // Load prompt template if selected
        if (selectedPromptId && !customPrompt) {
          const promptTemplate = await Prompt.findById(selectedPromptId);
          if (promptTemplate) {
            promptText = _buildPromptFromTemplate(promptTemplate, product);
          }
        }

        if (promptText) {
          const customResult = await ai.customGenerate(promptText, {
            title: product.title,
            description: product.description,
            price: product.price,
            source: product.source,
            variants: product.variants,
            rawData: product.rawData,
          });

          try {
            aiContent = JSON.parse(customResult.match(/\{[\s\S]*\}/)?.[0] || '{}');
          } catch {
            aiContent = { description: customResult };
          }
        } else {
          aiContent = await ai.generateFullContent({
            title: product.title,
            description: product.description,
            price: product.price,
            source: product.source,
            variants: product.variants,
          });
        }

        // Apply AI content
        if (aiContent.title) productData.title = aiContent.title;
        if (aiContent.description) productData.description = aiContent.description;
        if (aiContent.tags) productData.tags = aiContent.tags;
        if (aiContent.metaTitle) productData.metaTitle = aiContent.metaTitle;
        if (aiContent.metaDescription) productData.metaDescription = aiContent.metaDescription;

        await ImportHistory.findByIdAndUpdate(importRecord._id, {
          title: productData.title,
          description: productData.description,
          aiRewritten: true,
          aiProvider: `${aiSettings.provider}/${aiSettings.model || 'default'}`,
        });
      } catch (aiErr) {
        console.error('AI rewrite failed:', aiErr.message);
        await ImportHistory.findByIdAndUpdate(importRecord._id, {
          aiError: aiErr.message,
        });
      }
    }

    // Step 3: Validate Shopify access token
    if (!store.accessToken || !store.accessToken.startsWith('shpat_')) {
      await ImportHistory.findByIdAndUpdate(importRecord._id, {
        status: 'failed',
        error: 'Invalid Shopify access token. Need Admin API token (shpat_...). Go to Shopify Admin → Settings → Apps → Develop apps → Create & install app → Copy Admin API access token. Then add it to .env as SHOPIFY_ADMIN_TOKEN=shpat_xxx',
      });
      return res.status(400).json({
        success: false,
        error: 'Shopify Admin API token not configured. Your current token is an App Secret (shpss_...), not an Admin API Access Token (shpat_...).',
        instructions: [
          '1. Go to your Shopify Admin: https://' + store.shopDomain + '/admin/settings/apps',
          '2. Click "Develop apps" → "Allow custom app development"',
          '3. Click "Create an app" → Name it "Importify"',
          '4. Click "Configure Admin API scopes" → Enable write_products, read_products',
          '5. Click "Install app"',
          '6. Copy the "Admin API access token" (starts with shpat_)',
          '7. Add to your .env file: SHOPIFY_ADMIN_TOKEN=shpat_your_token_here',
          '8. Restart the server',
        ],
      });
    }

    // Step 4: Publish to Shopify
    let shopifyProduct = null;
    try {
      const shopifyService = new ShopifyService(store.shopDomain, store.accessToken);
      shopifyProduct = await shopifyService.createProduct(productData);
    } catch (shopifyErr) {
      console.error('Shopify publish error:', shopifyErr.message);
      await ImportHistory.findByIdAndUpdate(importRecord._id, {
        status: 'failed',
        error: `Shopify API error: ${shopifyErr.message}`,
      });
      return res.status(500).json({
        success: false,
        error: `Shopify publish failed: ${shopifyErr.message}`,
        hint: 'Check that your Admin API access token is correct and has write_products scope.',
      });
    }

    // Step 5: Mark completed
    await ImportHistory.findByIdAndUpdate(importRecord._id, {
      status: 'completed',
      shopifyProductId: String(shopifyProduct.id),
      importedAt: new Date(),
    });

    res.json({
      success: true,
      import: importRecord,
      shopifyProduct: {
        id: shopifyProduct.id,
        title: shopifyProduct.title || productData.title,
        handle: shopifyProduct.handle,
      },
    });
  } catch (err) {
    console.error('Extension import error:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * AI Rewrite only (preview without importing)
 */
router.post('/ai-rewrite', verifyShopifySession, async (req, res) => {
  const { product, customPrompt = '', generateType = 'full' } = req.body;
  const shopDomain = req.shopDomain;

  if (!product) {
    return res.status(400).json({ error: 'Product data is required' });
  }

  try {
    const store = await Store.findOne({ shopDomain });
    if (!store?.aiSettings?.provider || !store?.aiSettings?.apiKey) {
      return res.status(400).json({
        error: 'AI not configured. Go to Dashboard > AI Settings to set up your AI provider.',
      });
    }

    const { provider, apiKey, model } = store.aiSettings;
    const ai = new AIService(provider, apiKey, model);

    let result;

    if (customPrompt) {
      const rawResult = await ai.customGenerate(customPrompt, {
        title: product.title,
        description: product.description,
        price: product.price,
        source: product.source,
      });

      try {
        result = JSON.parse(rawResult.match(/\{[\s\S]*\}/)?.[0] || '{}');
      } catch {
        result = { description: rawResult };
      }
    } else {
      switch (generateType) {
        case 'title':
          result = { title: await ai.generateTitle(product) };
          break;
        case 'description':
          result = { description: await ai.generateDescription(product) };
          break;
        case 'tags':
          result = { tags: await ai.generateTags(product) };
          break;
        case 'full':
        default:
          result = await ai.generateFullContent(product);
      }
    }

    res.json(result);
  } catch (err) {
    console.error('AI rewrite error:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * Build prompt text from a Prompt template
 */
function _buildPromptFromTemplate(template, product) {
  let prompt = '';

  if (template.titlePrompt) {
    prompt += `For the TITLE: ${template.titlePrompt}\n\n`;
  }
  if (template.shortDescriptionPrompt) {
    prompt += `For the SHORT DESCRIPTION: ${template.shortDescriptionPrompt}\n\n`;
  }
  if (template.longDescriptionPrompt) {
    prompt += `For the LONG DESCRIPTION: ${template.longDescriptionPrompt}\n\n`;
  }
  if (template.tagsPrompt) {
    prompt += `For TAGS: ${template.tagsPrompt}\n\n`;
  }
  if (template.metaTitlePrompt) {
    prompt += `For META TITLE: ${template.metaTitlePrompt}\n\n`;
  }
  if (template.metaDescriptionPrompt) {
    prompt += `For META DESCRIPTION: ${template.metaDescriptionPrompt}\n\n`;
  }

  if (template.tone) {
    prompt += `Overall TONE: ${template.tone}\n`;
  }
  if (template.language) {
    prompt += `LANGUAGE: ${template.language}\n`;
  }

  prompt += `\nRespond with a JSON object containing: title, description, tags (array), metaTitle, metaDescription\n`;
  prompt += `Product info: Title: "${product.title}", Price: $${product.price}, Source: ${product.source}\n`;
  if (product.description) {
    prompt += `Original Description: "${product.description.substring(0, 500)}"\n`;
  }

  return prompt;
}

module.exports = router;
