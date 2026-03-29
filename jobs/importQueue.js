const Bull = require('bull');
const config = require('../config');
const ImportHistory = require('../models/ImportHistory');
const Store = require('../models/Store');
const ShopifyService = require('../services/shopify');
const AIService = require('../services/ai');
const aliexpressService = require('../services/aliexpress');
const alibabaService = require('../services/alibaba');
const temuService = require('../services/temu');

const importQueue = new Bull('product-import', config.redis.url, {
  defaultJobOptions: {
    attempts: 2,
    backoff: { type: 'exponential', delay: 2000 },
    removeOnComplete: 50,
    removeOnFail: 100,
    timeout: 60000, // 60 second timeout per job
  },
});

/**
 * Full Pipeline: Scrape → AI Analyze & Rewrite → Publish to Shopify
 */
importQueue.process(async (job) => {
  const {
    importId,
    shopDomain,
    source,
    sourceUrl,
    keyword,
    useAI = true,       // enable/disable AI rewrite
    customPrompt = '',  // user's custom AI prompt
  } = job.data;

  try {
    // ===== STEP 1: Update status =====
    await ImportHistory.findByIdAndUpdate(importId, { status: 'processing' });
    job.progress(5);

    // Get store with AI settings
    const store = await Store.findOne({ shopDomain });
    if (!store) throw new Error('Store not found');

    // ===== STEP 2: SCRAPE - Fetch product data from source =====
    let productData;
    const service = _getService(source);

    if (sourceUrl) {
      productData = await service.getProductByUrl(sourceUrl);
    } else if (keyword) {
      const results = await service.searchByKeyword(keyword);
      if (results.length === 0) throw new Error('No products found');
      productData = results[0];
    } else {
      throw new Error('No URL or keyword provided');
    }

    job.progress(30);

    // Save raw scraped data
    await ImportHistory.findByIdAndUpdate(importId, {
      title: productData.title,
      description: productData.description,
      images: productData.images,
      price: productData.price,
      compareAtPrice: productData.compareAtPrice,
      variants: productData.variants,
      sourceProductId: productData.id,
      rawScrapedData: productData.rawData || {},
    });

    job.progress(40);

    // ===== STEP 3: AI ANALYZE & REWRITE =====
    const aiSettings = store.aiSettings;
    const shouldUseAI = useAI && aiSettings?.provider && aiSettings?.apiKey;

    if (shouldUseAI) {
      try {
        const ai = new AIService(aiSettings.provider, aiSettings.apiKey, aiSettings.model);

        let aiContent;

        if (customPrompt) {
          // User provided custom prompt - use it
          const customResult = await ai.customGenerate(customPrompt, {
            title: productData.title,
            description: productData.description,
            price: productData.price,
            source: productData.source,
            variants: productData.variants,
            rawData: productData.rawData,
          });

          // Try to parse as JSON, otherwise use as description
          try {
            aiContent = JSON.parse(customResult.match(/\{[\s\S]*\}/)?.[0] || '{}');
          } catch {
            aiContent = { description: customResult };
          }
        } else {
          // Use default full content generation
          aiContent = await ai.generateFullContent({
            title: productData.title,
            description: productData.description,
            price: productData.price,
            source: productData.source,
            variants: productData.variants,
          });
        }

        // Override with AI-generated content
        if (aiContent.title) productData.title = aiContent.title;
        if (aiContent.description) productData.description = aiContent.description;
        if (aiContent.tags) productData.tags = aiContent.tags;
        if (aiContent.metaTitle) productData.metaTitle = aiContent.metaTitle;
        if (aiContent.metaDescription) productData.metaDescription = aiContent.metaDescription;

        // Save AI-rewritten data
        await ImportHistory.findByIdAndUpdate(importId, {
          title: productData.title,
          description: productData.description,
          aiRewritten: true,
          aiProvider: `${aiSettings.provider}/${aiSettings.model || 'default'}`,
        });

        job.progress(65);
      } catch (aiErr) {
        // AI failed - continue with original content, log the error
        console.error(`AI rewrite failed for import ${importId}:`, aiErr.message);
        await ImportHistory.findByIdAndUpdate(importId, {
          aiError: aiErr.message,
        });
      }
    }

    job.progress(70);

    // ===== STEP 4: VALIDATE TOKEN & PUBLISH TO SHOPIFY =====
    if (!store.accessToken || !store.accessToken.startsWith('shpat_')) {
      throw new Error('Invalid Shopify token. Need Admin API access token (shpat_...). Go to Shopify Admin → Settings → Apps → Develop apps → Create app → Install → Copy Admin API token. Add to .env as SHOPIFY_ADMIN_TOKEN=shpat_xxx');
    }

    let shopifyProduct = null;
    const shopifyService = new ShopifyService(store.shopDomain, store.accessToken);
    shopifyProduct = await shopifyService.createProduct(productData);

    job.progress(90);

    // ===== STEP 5: Mark completed =====
    await ImportHistory.findByIdAndUpdate(importId, {
      status: 'completed',
      shopifyProductId: String(shopifyProduct.id),
      importedAt: new Date(),
    });

    job.progress(100);

    return {
      shopifyProductId: shopifyProduct.id,
      title: productData.title,
      aiRewritten: shouldUseAI,
    };
  } catch (err) {
    await ImportHistory.findByIdAndUpdate(importId, {
      status: 'failed',
      error: err.message,
    });
    throw err;
  }
});

function _getService(source) {
  switch (source) {
    case 'aliexpress': return aliexpressService;
    case 'alibaba': return alibabaService;
    case 'temu': return temuService;
    default: throw new Error(`Unknown source: ${source}`);
  }
}

// Event listeners
importQueue.on('completed', (job, result) => {
  const aiTag = result.aiRewritten ? ' [AI Rewritten]' : '';
  console.log(`✓ Import job ${job.id} completed: ${result.title}${aiTag}`);
});

importQueue.on('failed', (job, err) => {
  console.error(`✗ Import job ${job.id} failed: ${err.message}`);
});

module.exports = importQueue;
