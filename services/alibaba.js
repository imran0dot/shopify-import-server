const axios = require('axios');
const cheerio = require('cheerio');
const apifyScraper = require('./apifyScraper');

/**
 * Alibaba Product Scraper using Apify
 * Extracts data directly in browser to bypass Captcha
 */

class AlibabaService {
  constructor() {
    this.userAgent =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  }

  /**
   * Scrape single product by URL
   */
  async getProductByUrl(url) {
    try {
      // Use Apify's in-browser extraction (best for Alibaba)
      if (apifyScraper.isConfigured()) {
        try {
          const data = await apifyScraper.scrapeAlibabaProduct(url);

          // Generate SKUs for variants
          const variants = (data.variants || []).map(v => ({
            ...v,
            sku: this._generateSKU(),
          }));

          return {
            id: this._extractProductId(url),
            title: data.title || 'Product',
            description: data.description || '',
            price: data.price || 0,
            compareAtPrice: data.compareAtPrice || 0,
            images: data.images || [],
            variants,
            url,
            source: 'alibaba',
            rawData: {
              moq: data.moq || '',
              supplier: data.supplier || '',
              rating: data.rating || 0,
              specifications: [],
              categories: [],
              reviews: data.reviews || 0,
              orders: 0,
            },
          };
        } catch (err) {
          console.warn('Apify product extraction failed:', err.message);
        }
      }

      // Fallback: direct HTTP + Cheerio
      return await this._scrapeProductDirect(url);
    } catch (err) {
      console.error(`Product scrape error for ${url}:`, err.message);
      throw new Error(`Failed to scrape product: ${err.message}`);
    }
  }

  /**
   * Search products by keyword
   */
  async searchByKeyword(keyword, page = 1) {
    try {
      // Use Apify's in-browser search extraction
      if (apifyScraper.isConfigured()) {
        try {
          const products = await apifyScraper.searchAlibaba(keyword, page);
          return products;
        } catch (err) {
          console.warn('Apify search failed:', err.message);
        }
      }

      // Fallback: direct HTTP
      return await this._searchDirect(keyword, page);
    } catch (err) {
      console.error(`Search error for "${keyword}":`, err.message);
      throw new Error(`Failed to search Alibaba: ${err.message}`);
    }
  }

  /**
   * Generate random 4-character alphanumeric SKU
   */
  _generateSKU() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let sku = '';
    for (let i = 0; i < 4; i++) {
      sku += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return sku;
  }

  /**
   * Direct HTTP scrape (fallback when Apify unavailable)
   */
  async _scrapeProductDirect(url) {
    const response = await axios.get(url, {
      headers: { 'User-Agent': this.userAgent },
      timeout: 10000,
    });

    const $ = cheerio.load(response.data);

    // Try JSON-LD first
    const jsonLd = this._extractJsonLd($);
    if (jsonLd) {
      return {
        id: this._extractProductId(url),
        title: jsonLd.name || 'Product',
        description: jsonLd.description || '',
        price: parseFloat(jsonLd.offers?.lowPrice || jsonLd.offers?.price || 0),
        compareAtPrice: parseFloat(jsonLd.offers?.highPrice || 0),
        images: Array.isArray(jsonLd.image) ? jsonLd.image : (jsonLd.image ? [jsonLd.image] : []),
        variants: [],
        url,
        source: 'alibaba',
        rawData: {
          moq: '',
          supplier: typeof jsonLd.brand === 'object' ? jsonLd.brand.name : (jsonLd.brand || ''),
          rating: parseFloat(jsonLd.aggregateRating?.ratingValue || 0),
          specifications: [],
          categories: [],
          reviews: parseInt(jsonLd.aggregateRating?.reviewCount || 0),
          orders: 0,
        },
      };
    }

    // HTML parsing fallback
    const title =
      $('h1').first().text().trim() ||
      $('[class*="product-title"]').first().text().trim() ||
      $('meta[property="og:title"]').attr('content') ||
      $('title').text().trim() ||
      'Product';

    const images = [];
    $('img[src*="alicdn"], img[src*="alibaba"]').each((_, img) => {
      const src = $(img).attr('src') || $(img).attr('data-src');
      if (src && !src.includes('placeholder') && !src.includes('data:image')) {
        const fullUrl = src.startsWith('//') ? `https:${src}` : src;
        if (!images.includes(fullUrl)) images.push(fullUrl);
      }
    });

    return {
      id: this._extractProductId(url),
      title: title.replace(/\s+/g, ' ').trim(),
      description: $('meta[name="description"]').attr('content') || '',
      price: 0,
      compareAtPrice: 0,
      images: [...new Set(images)].slice(0, 15),
      variants: [],
      url,
      source: 'alibaba',
      rawData: {
        moq: '',
        supplier: '',
        rating: 0,
        specifications: [],
        categories: [],
        reviews: 0,
        orders: 0,
      },
    };
  }

  /**
   * Direct HTTP search (fallback)
   */
  async _searchDirect(keyword, page) {
    try {
      const url = `https://www.alibaba.com/trade/search?SearchText=${encodeURIComponent(keyword)}&pageNumber=${page}`;
      const response = await axios.get(url, {
        headers: { 'User-Agent': this.userAgent },
        timeout: 10000,
      });

      const $ = cheerio.load(response.data);
      const products = [];

      // Try multiple selector strategies
      $('[class*="organic-list"] [class*="list-item"], [class*="search-card"], [class*="product-card"]').slice(0, 20).each((_, el) => {
        const $item = $(el);
        const title = $item.find('h2, [class*="title"], a[title]').first().text().trim()
          || $item.find('a').first().attr('title') || '';
        const image = $item.find('img').attr('src') || $item.find('img').attr('data-src');
        const link = $item.find('a[href*="product"]').attr('href') || $item.find('a').first().attr('href');

        if (title && title.length > 5) {
          products.push({
            title: title.substring(0, 200),
            price: 0,
            image: image?.startsWith('//') ? `https:${image}` : image,
            url: link?.startsWith('//') ? `https:${link}` : (link?.startsWith('/') ? `https://www.alibaba.com${link}` : link),
            source: 'alibaba',
          });
        }
      });

      return products;
    } catch (err) {
      console.warn('Direct search failed:', err.message);
      return [];
    }
  }

  _extractJsonLd($) {
    let product = null;
    $('script[type="application/ld+json"]').each((_, el) => {
      try {
        const json = JSON.parse($(el).html());
        if (json['@type'] === 'Product') product = json;
      } catch { /* ignore */ }
    });
    return product;
  }

  _extractProductId(url) {
    if (!url) return null;
    const match =
      url.match(/\/product-detail\/[^/]*_(\d+)\.html/) ||
      url.match(/\/(\d+)\.html/) ||
      url.match(/productId=(\d+)/);
    return match ? match[1] : null;
  }
}

module.exports = new AlibabaService();
