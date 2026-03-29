const express = require('express');
const crypto = require('crypto');
const axios = require('axios');
const config = require('../config');
const Store = require('../models/Store');

const router = express.Router();

// Step 1: Redirect to Shopify OAuth
router.get('/install', (req, res) => {
  const { shop } = req.query;

  if (!shop) {
    return res.status(400).json({ error: 'Missing shop parameter' });
  }

  const nonce = crypto.randomBytes(16).toString('hex');
  req.session.nonce = nonce;
  req.session.shop = shop;

  const redirectUri = `${config.shopify.host}/api/auth/callback`;
  const scopes = config.shopify.scopes.join(',');

  const installUrl = `https://${shop}/admin/oauth/authorize?client_id=${config.shopify.apiKey}&scope=${scopes}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${nonce}`;

  res.redirect(installUrl);
});

// Step 2: Handle OAuth callback
router.get('/callback', async (req, res) => {
  const { shop, code, state, hmac } = req.query;

  // Verify nonce
  if (state !== req.session.nonce) {
    return res.status(403).json({ error: 'Invalid nonce' });
  }

  // Verify HMAC
  const queryParams = { ...req.query };
  delete queryParams.hmac;
  delete queryParams.signature;

  const sortedParams = Object.keys(queryParams)
    .sort()
    .map(key => `${key}=${queryParams[key]}`)
    .join('&');

  const generatedHmac = crypto
    .createHmac('sha256', config.shopify.apiSecret)
    .update(sortedParams)
    .digest('hex');

  if (generatedHmac !== hmac) {
    return res.status(403).json({ error: 'HMAC validation failed' });
  }

  try {
    // Exchange code for access token
    const tokenResponse = await axios.post(
      `https://${shop}/admin/oauth/access_token`,
      {
        client_id: config.shopify.apiKey,
        client_secret: config.shopify.apiSecret,
        code,
      }
    );

    const { access_token } = tokenResponse.data;

    // Save store to database
    await Store.findOneAndUpdate(
      { shopDomain: shop },
      {
        shopDomain: shop,
        accessToken: access_token,
        installedAt: new Date(),
        isActive: true,
      },
      { upsert: true, new: true }
    );

    req.session.shop = shop;
    req.session.accessToken = access_token;

    // Redirect to app
    res.redirect(`${config.shopify.host}/?shop=${shop}`);
  } catch (err) {
    console.error('OAuth callback error:', err.message);
    res.status(500).json({ error: 'Failed to complete OAuth' });
  }
});

// Get current session info
router.get('/session', async (req, res) => {
  const shop = req.session?.shop || req.query.shop;

  if (!shop) {
    return res.json({ authenticated: false });
  }

  const store = await Store.findOne({ shopDomain: shop, isActive: true });
  if (!store) {
    return res.json({ authenticated: false });
  }

  res.json({
    authenticated: true,
    shop: store.shopDomain,
  });
});

module.exports = router;
