const axios = require('axios');
const cheerio = require('cheerio');
const config = require('../config');

class TemuService {
  /**
   * Temu has no official API. Uses scraping service (ScrapingBee/Bright Data)
   * or direct scraping as fallback.
   */
  async searchByKeyword(keyword, page = 1) {
    const url = `https://www.temu.com/search_result.html?search_key=${encodeURIComponent(keyword)}&page=${page}`;
    return this._fetchViaScrapingService(url, 'search');
  }

  async getProductByUrl(url) {
    return this._fetchViaScrapingService(url, 'product');
  }

  async _fetchViaScrapingService(url, type) {
    if (config.scraping.apiKey && config.scraping.service === 'scrapingbee') {
      return this._fetchViaScrapingBee(url, type);
    }

    if (config.scraping.apiKey && config.scraping.service === 'brightdata') {
      return this._fetchViaBrightData(url, type);
    }

    // Direct scraping fallback (may be blocked)
    return this._directScrape(url, type);
  }

  async _fetchViaScrapingBee(url, type) {
    try {
      const response = await axios.get('https://app.scrapingbee.com/api/v1/', {
        params: {
          api_key: config.scraping.apiKey,
          url,
          render_js: 'true',
          premium_proxy: 'true',
        },
        timeout: 30000,
      });

      const $ = cheerio.load(response.data);
      return type === 'search' ? this._parseSearchResults($) : this._parseProductPage($, url);
    } catch (err) {
      console.error('ScrapingBee error:', err.message);
      throw new Error('Failed to fetch Temu via ScrapingBee');
    }
  }

  async _fetchViaBrightData(url, type) {
    try {
      const response = await axios.get(url, {
        proxy: {
          host: 'brd.superproxy.io',
          port: 22225,
          auth: {
            username: config.scraping.apiKey,
            password: '',
          },
        },
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        timeout: 30000,
      });

      const $ = cheerio.load(response.data);
      return type === 'search' ? this._parseSearchResults($) : this._parseProductPage($, url);
    } catch (err) {
      console.error('Bright Data error:', err.message);
      throw new Error('Failed to fetch Temu via Bright Data');
    }
  }

  async _directScrape(url, type) {
    try {
      const response = await axios.get(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          'Accept': 'text/html,application/xhtml+xml',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        timeout: 15000,
      });

      const $ = cheerio.load(response.data);
      return type === 'search' ? this._parseSearchResults($) : this._parseProductPage($, url);
    } catch (err) {
      console.error('Temu direct scrape error:', err.message);
      throw new Error('Failed to scrape Temu. Consider using a scraping service (ScrapingBee/Bright Data).');
    }
  }

  _parseSearchResults($) {
    const products = [];

    // Try JSON-LD first
    $('script[type="application/ld+json"]').each((_, el) => {
      try {
        const json = JSON.parse($(el).html());
        if (json['@type'] === 'ItemList' && json.itemListElement) {
          json.itemListElement.forEach(item => {
            products.push({
              title: item.name,
              price: parseFloat(item.offers?.price || 0),
              image: item.image,
              url: item.url,
              source: 'temu',
            });
          });
        }
      } catch { /* ignore */ }
    });

    if (products.length > 0) return products;

    // Fallback: parse HTML
    $('[class*="product-card"], [class*="search-item"]').each((_, el) => {
      const $el = $(el);
      products.push({
        title: $el.find('[class*="title"]').text().trim(),
        price: parseFloat($el.find('[class*="price"]').text().replace(/[^0-9.]/g, '')) || 0,
        image: $el.find('img').attr('src'),
        url: $el.find('a').attr('href'),
        source: 'temu',
      });
    });

    return products;
  }

  _parseProductPage($, url) {
    // Try JSON-LD
    let productData = null;
    $('script[type="application/ld+json"]').each((_, el) => {
      try {
        const json = JSON.parse($(el).html());
        if (json['@type'] === 'Product') {
          productData = json;
        }
      } catch { /* ignore */ }
    });

    if (productData) {
      return {
        id: this._extractProductId(url),
        title: productData.name,
        description: productData.description || '',
        price: parseFloat(productData.offers?.lowPrice || productData.offers?.price || 0),
        compareAtPrice: parseFloat(productData.offers?.highPrice || 0),
        images: Array.isArray(productData.image) ? productData.image : [productData.image],
        variants: [],
        url,
        source: 'temu',
      };
    }

    // Fallback HTML parsing
    const title = $('h1').first().text().trim();
    const images = [];
    $('[class*="gallery"] img, [class*="product-image"] img').each((_, img) => {
      const src = $(img).attr('src') || $(img).attr('data-src');
      if (src && !images.includes(src)) images.push(src);
    });

    return {
      id: this._extractProductId(url),
      title,
      description: $('[class*="description"], [class*="detail"]').text().trim().substring(0, 5000),
      price: parseFloat($('[class*="price"]').first().text().replace(/[^0-9.]/g, '')) || 0,
      compareAtPrice: 0,
      images: images.slice(0, 10),
      variants: [],
      url,
      source: 'temu',
    };
  }

  _extractProductId(url) {
    const match = url.match(/goods-(\d+)/) || url.match(/[?&]goods_id=(\d+)/);
    return match ? match[1] : null;
  }
}

module.exports = new TemuService();
