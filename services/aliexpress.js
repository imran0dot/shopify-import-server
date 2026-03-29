const axios = require('axios');
const cheerio = require('cheerio');
const config = require('../config');

class AliExpressService {
  /**
   * Search products via AliExpress Affiliate API (recommended for production)
   */
  async searchByKeyword(keyword, page = 1) {
    if (config.aliexpress.appKey) {
      return this._searchViaAPI(keyword, page);
    }
    return this._searchViaScrape(keyword, page);
  }

  /**
   * Fetch product details by URL
   */
  async getProductByUrl(url) {
    const productId = this._extractProductId(url);
    if (!productId) {
      throw new Error('Invalid AliExpress URL');
    }

    if (config.aliexpress.appKey) {
      return this._getProductViaAPI(productId);
    }
    return this._scrapeProduct(url);
  }

  // --- API Methods (AliExpress Affiliate API) ---

  async _searchViaAPI(keyword, page) {
    try {
      const response = await axios.get('https://api-sg.aliexpress.com/sync', {
        params: {
          method: 'aliexpress.affiliate.product.query',
          app_key: config.aliexpress.appKey,
          keywords: keyword,
          page_no: page,
          page_size: 20,
          target_currency: 'USD',
          target_language: 'EN',
          sort: 'SALE_PRICE_ASC',
        },
      });

      const products = response.data?.aliexpress_affiliate_product_query_response?.resp_result?.result?.products?.product || [];

      return products.map(p => ({
        id: p.product_id,
        title: p.product_title,
        price: parseFloat(p.target_sale_price),
        originalPrice: parseFloat(p.target_original_price),
        image: p.product_main_image_url,
        url: p.product_detail_url,
        source: 'aliexpress',
        rating: p.evaluate_rate,
        orders: p.lastest_volume,
      }));
    } catch (err) {
      console.error('AliExpress API search error:', err.message);
      throw new Error('Failed to search AliExpress products');
    }
  }

  async _getProductViaAPI(productId) {
    try {
      const response = await axios.get('https://api-sg.aliexpress.com/sync', {
        params: {
          method: 'aliexpress.affiliate.productdetail.get',
          app_key: config.aliexpress.appKey,
          product_ids: productId,
          target_currency: 'USD',
          target_language: 'EN',
          fields: 'title,product_main_image_url,product_small_image_urls,target_sale_price,target_original_price,evaluate_rate,product_detail_url',
        },
      });

      const product = response.data?.aliexpress_affiliate_productdetail_get_response?.resp_result?.result?.products?.product?.[0];

      if (!product) throw new Error('Product not found');

      return {
        id: product.product_id,
        title: product.product_title,
        description: '',
        price: parseFloat(product.target_sale_price),
        compareAtPrice: parseFloat(product.target_original_price),
        images: product.product_small_image_urls?.string || [product.product_main_image_url],
        variants: [],
        url: product.product_detail_url,
        source: 'aliexpress',
      };
    } catch (err) {
      console.error('AliExpress API product detail error:', err.message);
      throw new Error('Failed to fetch AliExpress product details');
    }
  }

  // --- Scraping Fallback ---

  async _searchViaScrape(keyword, page) {
    try {
      const response = await axios.get(`https://www.aliexpress.com/wholesale`, {
        params: { SearchText: keyword, page },
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        timeout: 15000,
      });

      const $ = cheerio.load(response.data);
      const products = [];

      $('[class*="SearchResultItem"]').each((_, el) => {
        const $el = $(el);
        products.push({
          title: $el.find('[class*="title"]').text().trim(),
          price: parseFloat($el.find('[class*="price"]').text().replace(/[^0-9.]/g, '')),
          image: $el.find('img').attr('src'),
          url: $el.find('a').attr('href'),
          source: 'aliexpress',
        });
      });

      return products;
    } catch (err) {
      console.error('AliExpress scrape search error:', err.message);
      throw new Error('Failed to search AliExpress (scraping). Consider using the Affiliate API.');
    }
  }

  async _scrapeProduct(url) {
    try {
      const response = await axios.get(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        timeout: 15000,
      });

      const $ = cheerio.load(response.data);

      // Try to extract JSON-LD structured data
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
          source: 'aliexpress',
        };
      }

      // Fallback: parse HTML
      const title = $('h1').first().text().trim();
      const images = [];
      $('img[src*="ae01.alicdn.com"]').each((_, img) => {
        const src = $(img).attr('src');
        if (src && !images.includes(src)) images.push(src);
      });

      return {
        id: this._extractProductId(url),
        title,
        description: $('[class*="description"]').text().trim().substring(0, 5000),
        price: 0,
        compareAtPrice: 0,
        images: images.slice(0, 10),
        variants: [],
        url,
        source: 'aliexpress',
      };
    } catch (err) {
      console.error('AliExpress scrape error:', err.message);
      throw new Error('Failed to scrape AliExpress product');
    }
  }

  _extractProductId(url) {
    const match = url.match(/\/(\d+)\.html/);
    return match ? match[1] : null;
  }
}

module.exports = new AliExpressService();
