const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

module.exports = {
  shopify: {
    apiKey: process.env.SHOPIFY_API_KEY,
    apiSecret: process.env.SHOPIFY_API_SECRET,
    scopes: (process.env.SHOPIFY_SCOPES || 'write_products,read_products').split(','),
    host: process.env.HOST,
  },
  mongodb: {
    uri: process.env.MONGODB_URI || 'mongodb://localhost:27017/importify',
  },
  redis: {
    url: process.env.REDIS_URL || 'redis://localhost:6379',
  },
  session: {
    secret: process.env.SESSION_SECRET || 'importify-secret-change-me',
  },
  aliexpress: {
    appKey: process.env.ALIEXPRESS_APP_KEY,
    appSecret: process.env.ALIEXPRESS_APP_SECRET,
  },
  alibaba: {
    appKey: process.env.ALIBABA_APP_KEY,
    appSecret: process.env.ALIBABA_APP_SECRET,
  },
  scraping: {
    apiKey: process.env.SCRAPING_SERVICE_API_KEY,
    service: process.env.SCRAPING_SERVICE || 'scrapingbee',
  },
  apify: {
    token: process.env.APIFY_TOKEN || process.env.APIFY_API_TOKEN,
  },
  port: process.env.PORT || 3001,
};
