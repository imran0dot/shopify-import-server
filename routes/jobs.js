const express = require('express');
const { verifyShopifySession } = require('../middleware/auth');
const ImportHistory = require('../models/ImportHistory');

const router = express.Router();

// Get job status (now uses ImportHistory instead of Bull)
router.get('/:jobId', verifyShopifySession, async (req, res) => {
  try {
    const importRecord = await ImportHistory.findById(req.params.jobId);
    if (!importRecord) {
      return res.status(404).json({ error: 'Job not found' });
    }

    res.json({
      id: importRecord._id,
      state: importRecord.status,
      progress: importRecord.status === 'completed' ? 100 : importRecord.status === 'processing' ? 50 : 0,
      data: { source: importRecord.source, title: importRecord.title },
      result: importRecord.status === 'completed' ? { shopifyProductId: importRecord.shopifyProductId } : null,
      failedReason: importRecord.error || null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get queue stats
router.get('/', verifyShopifySession, async (req, res) => {
  try {
    const shopDomain = req.shopDomain;
    const [pending, processing, completed, failed] = await Promise.all([
      ImportHistory.countDocuments({ shopDomain, status: 'pending' }),
      ImportHistory.countDocuments({ shopDomain, status: 'processing' }),
      ImportHistory.countDocuments({ shopDomain, status: 'completed' }),
      ImportHistory.countDocuments({ shopDomain, status: 'failed' }),
    ]);

    res.json({ waiting: pending, active: processing, completed, failed });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
