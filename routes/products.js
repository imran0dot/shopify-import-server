const express = require('express');
const { verifyShopifySession } = require('../middleware/auth');
const aliexpressService = require('../services/aliexpress');
const alibabaService = require('../services/alibaba');
const temuService = require('../services/temu');

const router = express.Router();

// Search products across sources
router.get('/search', verifyShopifySession, async (req, res) => {
  const { keyword, source, page = 1 } = req.query;

  if (!keyword) {
    return res.status(400).json({ error: 'Keyword is required' });
  }

  try {
    let results = [];
    const sources = source ? [source] : ['aliexpress', 'alibaba', 'temu'];

    const promises = sources.map(async (src) => {
      try {
        const service = _getService(src);
        const products = await service.searchByKeyword(keyword, parseInt(page));
        return products;
      } catch (err) {
        console.error(`Search error for ${src}:`, err.message);
        return [];
      }
    });

    const allResults = await Promise.all(promises);
    results = allResults.flat();

    res.json({ products: results, total: results.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Fetch product details by URL
router.get('/fetch', verifyShopifySession, async (req, res) => {
  const { url } = req.query;

  if (!url) {
    return res.status(400).json({ error: 'URL is required' });
  }

  try {
    const source = _detectSource(url);
    const service = _getService(source);
    const product = await service.getProductByUrl(url);

    res.json({ product });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function _getService(source) {
  switch (source) {
    case 'aliexpress': return aliexpressService;
    case 'alibaba': return alibabaService;
    case 'temu': return temuService;
    default: throw new Error(`Unsupported source: ${source}`);
  }
}

function _detectSource(url) {
  if (url.includes('aliexpress.com')) return 'aliexpress';
  if (url.includes('alibaba.com')) return 'alibaba';
  if (url.includes('temu.com')) return 'temu';
  throw new Error('Unsupported URL. Supported: AliExpress, Alibaba, Temu');
}

module.exports = router;
