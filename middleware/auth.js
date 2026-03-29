const Store = require('../models/Store');

const DEV_SHOP = process.env.DEV_SHOP_DOMAIN || 'ffkz2m-y7.myshopify.com';
const IS_DEV = process.env.NODE_ENV !== 'production';

async function verifyShopifySession(req, res, next) {
  const { shop } = req.query;
  const sessionShop = req.session?.shop;

  let shopDomain = shop || sessionShop;

  // In dev mode: fallback to DEV_SHOP if no shop provided
  if (!shopDomain && IS_DEV) {
    shopDomain = DEV_SHOP;
  }

  if (!shopDomain) {
    return res.status(401).json({ error: 'Unauthorized: No shop found' });
  }

  try {
    let store = await Store.findOne({ shopDomain });

    // In dev mode: auto-create/update store if not exists
    if (!store && IS_DEV) {
      const token = _getAccessToken();
      store = await Store.create({
        shopDomain,
        accessToken: token,
        isActive: true,
        installedAt: new Date(),
      });
      console.log(`✓ Dev store auto-created: ${shopDomain} (token: ${token ? 'set' : 'missing'})`);
    }

    // Update token if env has a new one and DB has old/wrong one
    if (store) {
      const envToken = _getAccessToken();
      const cleanStoreToken = (store.accessToken || '').trim().replace(/[\r\n\t]/g, '');
      if (envToken && envToken.startsWith('shpat_') && (envToken !== cleanStoreToken || store.accessToken !== cleanStoreToken)) {
        store.accessToken = envToken;
        await store.save();
        console.log(`✓ Store access token updated/cleaned`);
      }
    }

    if (!store) {
      return res.status(401).json({ error: 'Unauthorized: Store not installed' });
    }

    // Save to session for future requests
    if (req.session) {
      req.session.shop = shopDomain;
    }

    req.shopDomain = store.shopDomain;
    req.accessToken = store.accessToken;
    req.store = store;
    next();
  } catch (err) {
    console.error('Auth middleware error:', err);
    res.status(500).json({ error: 'Authentication error' });
  }
}

/**
 * Get the best access token available
 * Priority: SHOPIFY_ADMIN_TOKEN > SHOPIFY_API_SECRET
 */
function _getAccessToken() {
  // Prefer the Admin API token (shpat_...)
  const adminToken = (process.env.SHOPIFY_ADMIN_TOKEN || '').trim().replace(/[\r\n\t]/g, '');
  if (adminToken && adminToken.startsWith('shpat_')) {
    return adminToken;
  }

  // Fallback to API secret (won't work for Admin API but allows dev to proceed)
  return (process.env.SHOPIFY_API_SECRET || 'dev-token').trim().replace(/[\r\n\t]/g, '');
}

module.exports = { verifyShopifySession };
