const { ApifyClient } = require('apify-client');
const config = require('../config');

/**
 * Shared Apify Scraper - handles Captcha & JS rendering for all sources
 */
class ApifyScraper {
  constructor() {
    this.token = config.apify.token;
    this.client = this.token ? new ApifyClient({ token: this.token }) : null;
  }

  isConfigured() {
    return !!this.client;
  }

  /**
   * Scrape a single URL and return rendered HTML
   */
  async scrapeUrl(url, options = {}) {
    if (!this.client) {
      throw new Error('Apify not configured - missing APIFY_TOKEN');
    }

    const {
      waitSeconds = 5,
      timeout = 120,
    } = options;

    console.log(`[Apify] Scraping: ${url}`);

    try {
      const input = {
        startUrls: [{ url }],
        useApifyProxy: true,
        pageLoadTimeoutSecs: 60,
        requestHandlerTimeoutSecs: 90,
        waitUntil: ['domcontentloaded'],
        maxRequestRetries: 2,
        pageFunction: `
          async function pageFunction(context) {
            const { request } = context;
            await new Promise(resolve => setTimeout(resolve, ${waitSeconds * 1000}));
            return {
              url: request.url,
              html: document.documentElement.outerHTML,
              title: document.title
            };
          }
        `,
      };

      const run = await this.client.actor('apify/web-scraper').call(input, { timeout });
      const { items } = await this.client.dataset(run.defaultDatasetId).listItems();

      if (items && items.length > 0 && items[0].html) {
        console.log(`[Apify] ✓ Success - ${items[0].html.length} bytes, title: "${items[0].title}"`);
        return items[0].html;
      }

      throw new Error('No content returned from Apify');
    } catch (err) {
      console.error(`[Apify] ✗ Failed: ${err.message}`);
      throw err;
    }
  }

  /**
   * Search Alibaba and extract product data directly in browser
   * More reliable than downloading full HTML
   */
  async searchAlibaba(keyword, page = 1) {
    if (!this.client) {
      throw new Error('Apify not configured - missing APIFY_TOKEN');
    }

    const url = `https://www.alibaba.com/trade/search?SearchText=${encodeURIComponent(keyword)}&pageNumber=${page}`;
    console.log(`[Apify] Alibaba search: "${keyword}" page ${page}`);

    try {
      const input = {
        startUrls: [{ url }],
        useApifyProxy: true,
        pageLoadTimeoutSecs: 90,
        requestHandlerTimeoutSecs: 120,
        waitUntil: ['load'],
        maxRequestRetries: 3,
        pageFunction: `
          async function pageFunction(context) {
            const { request } = context;

            // Wait for search results to load (up to 20 seconds)
            for (let i = 0; i < 40; i++) {
              const cards = document.querySelectorAll('[class*="offer"], [class*="card"], [class*="product"], a[href*="product-detail"]');
              if (cards.length > 3) break;
              await new Promise(resolve => setTimeout(resolve, 500));
            }

            // Extra wait for images to load
            await new Promise(resolve => setTimeout(resolve, 3000));

            // Extract products using DOM
            const products = [];

            // Strategy 1: Find product cards by common class patterns
            const allElements = document.querySelectorAll('div, li, article');
            const seen = new Set();

            allElements.forEach(el => {
              const cls = (el.className || '').toString().toLowerCase();

              // Look for product card containers
              if (cls.includes('card') || cls.includes('offer') || cls.includes('item')) {
                // Must have an <a> link and contain text
                const link = el.querySelector('a[href*="product-detail"], a[href*="alibaba.com"]');
                const titleEl = el.querySelector('h2, h3, h4, [class*="title"], a[title]');
                const imgEl = el.querySelector('img[src*="alicdn"], img[src*="alibaba"], img[data-src]');
                const priceEl = el.querySelector('[class*="price"]');

                if (link && titleEl) {
                  const title = titleEl.textContent?.trim() || titleEl.getAttribute('title') || '';
                  const href = link.href || link.getAttribute('href') || '';

                  if (title.length > 10 && !seen.has(title.substring(0, 30))) {
                    seen.add(title.substring(0, 30));

                    let priceText = priceEl?.textContent?.trim() || '';
                    // Extract first decimal number from price
                    let priceMatch = priceText.match(/(\\d+\\.\\d+)/);
                    let price = priceMatch ? parseFloat(priceMatch[1]) : 0;

                    let imgSrc = imgEl?.src || imgEl?.getAttribute('data-src') || '';

                    products.push({
                      title: title.substring(0, 300),
                      price,
                      image: imgSrc,
                      url: href.startsWith('//') ? 'https:' + href : href,
                    });
                  }
                }
              }
            });

            return {
              url: request.url,
              products,
              totalFound: products.length,
              pageTitle: document.title
            };
          }
        `,
      };

      const run = await this.client.actor('apify/web-scraper').call(input, { timeout: 240 });
      const { items } = await this.client.dataset(run.defaultDatasetId).listItems();

      if (items && items.length > 0) {
        const result = items[0];
        console.log(`[Apify] ✓ Search found ${result.totalFound} products`);
        return (result.products || []).map(p => ({
          ...p,
          source: 'alibaba',
        }));
      }

      return [];
    } catch (err) {
      console.error(`[Apify] ✗ Search failed: ${err.message}`);
      throw err;
    }
  }

  /**
   * Scrape Alibaba product detail page and extract data in browser
   */
  async scrapeAlibabaProduct(url) {
    if (!this.client) {
      throw new Error('Apify not configured - missing APIFY_TOKEN');
    }

    console.log(`[Apify] Alibaba product: ${url}`);

    try {
      const input = {
        startUrls: [{ url }],
        useApifyProxy: true,
        pageLoadTimeoutSecs: 60,
        requestHandlerTimeoutSecs: 90,
        waitUntil: ['domcontentloaded'],
        maxRequestRetries: 2,
        pageFunction: `
          async function pageFunction(context) {
            const { request } = context;

            // Wait for product content to load
            for (let i = 0; i < 40; i++) {
              const h1 = document.querySelector('h1');
              if (h1 && h1.textContent.trim().length > 5) break;
              await new Promise(resolve => setTimeout(resolve, 500));
            }

            // Extra wait for images
            await new Promise(resolve => setTimeout(resolve, 3000));

            // Extract product data
            const getText = (selectors) => {
              for (const sel of selectors) {
                const el = document.querySelector(sel);
                if (el && el.textContent?.trim()) return el.textContent.trim();
              }
              return '';
            };

            const title = getText(['h1', '[class*="product-title"]', '[class*="detail-title"]']);

            // Get price
            let priceText = getText(['[class*="price"]']);
            let priceMatch = priceText.match(/(\\d+\\.\\d+)/);
            let price = priceMatch ? parseFloat(priceMatch[1]) : 0;

            // Get images
            const images = [];
            document.querySelectorAll('img').forEach(img => {
              const src = img.src || img.getAttribute('data-src') || '';
              if (src && (src.includes('alicdn') || src.includes('alibaba')) && !src.includes('placeholder') && !src.includes('data:image')) {
                const fullUrl = src.startsWith('//') ? 'https:' + src : src;
                if (!images.includes(fullUrl)) images.push(fullUrl);
              }
            });

            // Get description
            let description = getText([
              '[class*="detail-description"]',
              '[class*="product-description"]',
              'meta[property="og:description"]',
              'meta[name="description"]'
            ]);
            if (!description) {
              const metaDesc = document.querySelector('meta[name="description"]');
              description = metaDesc ? metaDesc.getAttribute('content') : '';
            }

            // Get supplier
            let supplier = getText(['[class*="supplier"]', '[class*="company"]', '[class*="seller"]']);

            // Get MOQ
            let moq = getText(['[class*="moq"]', '[class*="minimum"]']);

            // Try JSON-LD
            let jsonLd = null;
            document.querySelectorAll('script[type="application/ld+json"]').forEach(script => {
              try {
                const data = JSON.parse(script.textContent);
                if (data['@type'] === 'Product') jsonLd = data;
              } catch {}
            });

            return {
              url: request.url,
              title: jsonLd?.name || title || document.title || 'Product',
              description: jsonLd?.description || description || '',
              price: parseFloat(jsonLd?.offers?.lowPrice || jsonLd?.offers?.price) || price,
              compareAtPrice: parseFloat(jsonLd?.offers?.highPrice) || 0,
              images: images.slice(0, 15),
              supplier: (typeof supplier === 'object') ? '' : (supplier || '').substring(0, 200),
              moq: (moq || '').substring(0, 100),
              rating: parseFloat(jsonLd?.aggregateRating?.ratingValue) || 0,
              reviews: parseInt(jsonLd?.aggregateRating?.reviewCount) || 0,
              pageTitle: document.title,
              hasJsonLd: !!jsonLd,
            };
          }
        `,
      };

      const run = await this.client.actor('apify/web-scraper').call(input, { timeout: 240 });
      const { items } = await this.client.dataset(run.defaultDatasetId).listItems();

      if (items && items.length > 0) {
        const data = items[0];
        console.log(`[Apify] ✓ Product: "${data.title?.substring(0, 50)}" | Price: $${data.price} | Images: ${data.images?.length}`);
        return data;
      }

      throw new Error('No data returned from Apify');
    } catch (err) {
      console.error(`[Apify] ✗ Product scrape failed: ${err.message}`);
      throw err;
    }
  }
}

// Singleton
module.exports = new ApifyScraper();
