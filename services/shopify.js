const axios = require('axios');

class ShopifyService {
  constructor(shopDomain, accessToken) {
    this.shopDomain = shopDomain;
    this.accessToken = (accessToken || '').trim().replace(/[\r\n\t]/g, '');
    this.baseUrl = `https://${shopDomain}/admin/api/2024-01`;
    this.headers = {
      'X-Shopify-Access-Token': this.accessToken,
      'Content-Type': 'application/json',
    };
  }

  /**
   * Create a product in Shopify store with proper options & variants
   */
  async createProduct(productData) {
    const { options, variants } = this._buildOptionsAndVariants(productData);

    const bodyHtml = this._buildDescriptionHtml(productData);

    const shopifyProduct = {
      product: {
        title: productData.title,
        body_html: bodyHtml,
        vendor: this._getVendorName(productData.source),
        product_type: productData.productType || '',
        tags: this._buildTags(productData),
        status: 'active',
        images: this._buildImages(productData),
        options,
        variants,
      },
    };

    // Add SEO meta fields if available
    if (productData.metaTitle || productData.metaDescription) {
      shopifyProduct.product.metafields_global_title_tag = productData.metaTitle || '';
      shopifyProduct.product.metafields_global_description_tag = productData.metaDescription || '';
    }

    try {
      const response = await axios.post(
        `${this.baseUrl}/products.json`,
        shopifyProduct,
        { headers: this.headers, timeout: 30000 }
      );

      const created = response.data.product;

      // If variants have images, link them
      await this._linkVariantImages(created, productData);

      return created;
    } catch (err) {
      const errorMsg = err.response?.data?.errors
        ? JSON.stringify(err.response.data.errors)
        : err.message;
      throw new Error(`Shopify create product failed: ${errorMsg}`);
    }
  }

  /**
   * Build Shopify options and variants from extracted data
   *
   * Shopify structure:
   *   options: [{ name: "Color" }, { name: "Size" }]
   *   variants: [{ option1: "Red", option2: "S", price: "10.00", sku: "..." }]
   */
  _buildOptionsAndVariants(productData) {
    const extractedOptions = productData.options || [];
    const extractedVariants = productData.variants || [];

    // No options/variants → single default variant
    if (extractedOptions.length === 0 && extractedVariants.length === 0) {
      return {
        options: [{ name: 'Title' }],
        variants: [{
          title: 'Default Title',
          option1: 'Default Title',
          price: String(productData.price || '0.00'),
          compare_at_price: productData.compareAtPrice ? String(productData.compareAtPrice) : null,
          sku: this._generateSKU(),
        }],
      };
    }

    // Build options (max 3 for Shopify)
    const shopifyOptions = extractedOptions.slice(0, 3).map(opt => ({
      name: opt.name || 'Option',
      values: opt.values.map(v => v.name),
    }));

    // If we have options but the variants were built from cartesian product
    if (extractedVariants.length > 0) {
      const shopifyVariants = extractedVariants.slice(0, 100).map(v => {
        const variant = {
          price: String(v.price || productData.price || '0.00'),
          compare_at_price: v.compareAtPrice ? String(v.compareAtPrice) : (productData.compareAtPrice ? String(productData.compareAtPrice) : null),
          sku: v.sku || this._generateSKU(),
          requires_shipping: true,
        };

        // Map option values - use option1/option2/option3 from extracted data
        if (v.option1) variant.option1 = v.option1;
        else if (v.title) {
          // Parse "Red / S / Cotton" format
          const parts = v.title.split('/').map(p => p.trim());
          if (parts[0]) variant.option1 = parts[0];
          if (parts[1]) variant.option2 = parts[1];
          if (parts[2]) variant.option3 = parts[2];
        }

        if (v.option2) variant.option2 = v.option2;
        if (v.option3) variant.option3 = v.option3;

        return variant;
      });

      return {
        options: shopifyOptions.length > 0 ? shopifyOptions : [{ name: 'Title' }],
        variants: shopifyVariants,
      };
    }

    // We have options but no pre-built variants — build from options
    // This shouldn't normally happen since content.js builds them, but just in case
    const allCombos = this._cartesian(extractedOptions.slice(0, 3).map(o => o.values));
    const shopifyVariants = allCombos.slice(0, 100).map(combo => {
      const parts = Array.isArray(combo) ? combo : [combo];
      const variant = {
        price: String(productData.price || '0.00'),
        compare_at_price: productData.compareAtPrice ? String(productData.compareAtPrice) : null,
        sku: this._generateSKU(),
        requires_shipping: true,
      };

      parts.forEach((p, i) => {
        variant[`option${i + 1}`] = p.name || p;
      });

      return variant;
    });

    return {
      options: shopifyOptions.length > 0 ? shopifyOptions : [{ name: 'Title' }],
      variants: shopifyVariants.length > 0 ? shopifyVariants : [{
        option1: 'Default Title',
        price: String(productData.price || '0.00'),
        sku: this._generateSKU(),
      }],
    };
  }

  /**
   * Build description HTML with video (if available) and 2 product images
   */
  _buildDescriptionHtml(productData) {
    let html = '';

    // Add product video at the top if available
    if (productData.videoUrl) {
      html += `<div style="margin-bottom:20px;text-align:center;">`;
      html += `<video controls style="max-width:100%;border-radius:8px;" preload="metadata">`;
      html += `<source src="${productData.videoUrl}" type="video/mp4">`;
      html += `</video></div>\n`;
    }

    // Add AI-rewritten or original description
    if (productData.description) {
      html += `<div style="margin-bottom:20px;">${productData.description}</div>\n`;
    }

    // Add 3-5 product images in description
    const allImages = [
      ...(productData.descriptionImages || []),
      ...(productData.images || []),
    ].filter((src, i, arr) => src && typeof src === 'string' && src.startsWith('http') && arr.indexOf(src) === i);

    const descImgs = allImages.slice(0, 5);
    if (descImgs.length > 0) {
      html += `<div style="margin:20px 0;">\n`;
      descImgs.forEach(src => {
        html += `<div style="margin-bottom:12px;text-align:center;"><img src="${src}" alt="${productData.title || 'Product'}" style="max-width:100%;border-radius:8px;"></div>\n`;
      });
      html += `</div>\n`;
    }

    // Default store description (always appended)
    html += this._getDefaultStoreDescription();

    return html;
  }

  /**
   * Default store description - appended to every product
   */
  _getDefaultStoreDescription() {
    return `
<div style="margin-top:30px;padding:24px;background:linear-gradient(135deg,#f8f9fa,#e9ecef);border-radius:12px;font-family:'Segoe UI',Tahoma,sans-serif;color:#333;line-height:1.8;">

  <h2 style="text-align:center;color:#2c3e50;margin-bottom:16px;font-size:18px;">🛍️ ১০০% অরিজিনাল প্রোডাক্ট | যা দেখছেন, তাই পাবেন</h2>

  <p style="margin-bottom:14px;">প্রিয় গ্রাহক,<br>
  আমাদের প্রতিটি প্রোডাক্ট সরাসরি অথেনটিক সোর্স থেকে সংগ্রহ করা হয়। ছবিতে আপনি যে প্রোডাক্টটি দেখছেন, হুবহু সেই একই প্রোডাক্ট আপনার হাতে পৌঁছে দেওয়া হবে — মান, রং, ডিজাইন সবকিছু অপরিবর্তিত। আমরা বিশ্বাস করি, গ্রাহকের আস্থাই আমাদের সবচেয়ে বড় সম্পদ, তাই প্রোডাক্টের গুণগত মানে আমরা কোনো ধরনের আপোষ করি না।</p>

  <p style="margin-bottom:14px;">প্রোডাক্টটি সম্পর্কে আরও বিস্তারিত জানতে বা যেকোনো প্রশ্ন থাকলে আমাদের WhatsApp-এ সরাসরি যোগাযোগ করতে পারেন। আমাদের টিম আপনাকে দ্রুততম সময়ে সহায়তা দিতে প্রস্তুত।</p>

  <hr style="border:none;border-top:1px solid #dee2e6;margin:18px 0;">

  <h3 style="color:#2c3e50;margin-bottom:12px;font-size:16px;">🔄 রিটার্ন ও রিফান্ড পলিসি</h3>
  <p style="margin-bottom:10px;">আপনার সন্তুষ্টি নিশ্চিত করতে আমরা <strong>৭ দিনের রিটার্ন পলিসি</strong> প্রদান করছি।</p>

  <p style="margin-bottom:6px;"><strong>✅ আমাদের ত্রুটিজনিত রিটার্ন (ফ্রি রিটার্ন)</strong></p>
  <p style="margin-bottom:10px;">যদি প্রোডাক্টে কোনো উৎপাদনগত ত্রুটি, ক্ষতি, অথবা ভুল প্রোডাক্ট ডেলিভারি হয়ে থাকে — সেক্ষেত্রে সম্পূর্ণ বিনামূল্যে রিটার্ন গ্রহণ করা হবে।</p>
  <ul style="margin-bottom:14px;padding-left:20px;">
    <li>প্রোডাক্টে উৎপাদনগত ত্রুটি বা ড্যামেজ থাকলে</li>
    <li>অর্ডারকৃত প্রোডাক্টের সাথে ডেলিভারিকৃত প্রোডাক্ট না মিললে</li>
    <li>প্রোডাক্টের রং, সাইজ বা স্পেসিফিকেশনে অমিল থাকলে</li>
  </ul>

  <p style="margin-bottom:6px;"><strong>📦 ব্যক্তিগত কারণে রিটার্ন</strong></p>
  <p style="margin-bottom:14px;">যদি প্রোডাক্টে কোনো সমস্যা না থাকা সত্ত্বেও আপনি ব্যক্তিগত কারণে রিটার্ন করতে চান, সেক্ষেত্রে শুধুমাত্র ডেলিভারি চার্জটি আপনাকে বহন করতে হবে।</p>

  <p style="margin-bottom:6px;"><strong>🤝 একটি বিশেষ অনুরোধ</strong></p>
  <p style="margin-bottom:14px;">অর্ডার করার আগে প্রোডাক্টের বিবরণ, সাইজ, রং এবং স্পেসিফিকেশন ভালোভাবে দেখে নেওয়ার অনুরোধ রইলো। কোনো বিষয়ে সন্দেহ থাকলে অর্ডারের আগেই আমাদের সাথে WhatsApp-এ যোগাযোগ করুন।</p>

  <hr style="border:none;border-top:1px solid #dee2e6;margin:18px 0;">

  <h3 style="color:#2c3e50;margin-bottom:12px;font-size:16px;">💎 কেন আমাদের থেকে কিনবেন?</h3>
  <ul style="margin-bottom:14px;padding-left:20px;list-style:none;">
    <li>✅ ১০০% অরিজিনাল প্রোডাক্ট — নকল বা ডুপ্লিকেটের কোনো সুযোগ নেই</li>
    <li>✅ ৭ দিনের রিটার্ন গ্যারান্টি — আপনার বিনিয়োগ সুরক্ষিত</li>
    <li>✅ দ্রুত ও নিরাপদ ডেলিভারি — যত্নসহকারে প্যাকেজিং ও শিপিং</li>
    <li>✅ ডেডিকেটেড কাস্টমার সাপোর্ট — WhatsApp-এ সরাসরি যোগাযোগ</li>
    <li>✅ স্বচ্ছ ব্যবসায়িক নীতি — কোনো লুকানো শর্ত নেই</li>
  </ul>

  <p style="text-align:center;margin-top:16px;font-weight:600;color:#2c3e50;">আমাদের উপর আস্থা রাখুন — নিশ্চিন্তে কেনাকাটা করুন। 🙏</p>

</div>`;
  }

  /**
   * Build product images array — includes variant swatch images
   */
  _buildImages(productData) {
    const allImages = [];
    const seen = new Set();

    // Add main product images
    if (productData.images) {
      productData.images.forEach(src => {
        if (src && typeof src === 'string' && src.startsWith('http') && !seen.has(src)) {
          seen.add(src);
          allImages.push(src);
        }
      });
    }

    // Add variant/option swatch images so they can be linked to variants
    if (productData.variants) {
      productData.variants.forEach(v => {
        if (v.image && typeof v.image === 'string' && v.image.startsWith('http') && !seen.has(v.image)) {
          seen.add(v.image);
          allImages.push(v.image);
        }
      });
    }

    return allImages.slice(0, 250).map((src, i) => ({
      src,
      position: i + 1,
    }));
  }

  /**
   * Link variant images to variants after product creation.
   *
   * Strategy: Upload each unique variant image via Shopify Images API,
   * get the Shopify image ID, then link all variants with that image.
   */
  async _linkVariantImages(createdProduct, originalData) {
    if (!originalData.variants || !createdProduct.variants) return;

    try {
      // Collect unique variant images and which variant indices use them
      const imageToVariants = new Map(); // originalImageUrl -> [shopifyVariantIndex, ...]
      for (let i = 0; i < originalData.variants.length && i < createdProduct.variants.length; i++) {
        const img = originalData.variants[i].image;
        if (!img || typeof img !== 'string' || !img.startsWith('http')) continue;
        if (!imageToVariants.has(img)) imageToVariants.set(img, []);
        imageToVariants.get(img).push(i);
      }

      if (imageToVariants.size === 0) return;

      // For each unique variant image, find or upload it and link to all its variants
      for (const [imageUrl, variantIndices] of imageToVariants) {
        let shopifyImageId = null;

        // First try to find it in already-uploaded product images
        const createdImages = createdProduct.images || [];
        for (const ci of createdImages) {
          if (!ci.src) continue;
          try {
            const origFile = new URL(imageUrl).pathname.split('/').pop().split('?')[0];
            if (ci.src.includes(origFile)) {
              shopifyImageId = ci.id;
              break;
            }
          } catch { /* skip */ }
        }

        // If not found, upload the image to the product
        if (!shopifyImageId) {
          try {
            const imgResponse = await axios.post(
              `${this.baseUrl}/products/${createdProduct.id}/images.json`,
              { image: { src: imageUrl, variant_ids: variantIndices.map(i => createdProduct.variants[i].id) } },
              { headers: this.headers, timeout: 30000 }
            );
            shopifyImageId = imgResponse.data?.image?.id;
          } catch (e) {
            console.log('Variant image upload failed:', e.message);
            continue;
          }
        }

        if (!shopifyImageId) continue;

        // Link all variants that use this image
        for (const vi of variantIndices) {
          const shopifyVariant = createdProduct.variants[vi];
          try {
            await axios.put(
              `${this.baseUrl}/variants/${shopifyVariant.id}.json`,
              { variant: { id: shopifyVariant.id, image_id: shopifyImageId } },
              { headers: this.headers }
            );
          } catch { /* skip */ }
        }
      }
    } catch (err) {
      console.log('Variant image linking error:', err.message);
    }
  }

  /**
   * Build tags string
   */
  _buildTags(productData) {
    const tags = [productData.source || '', 'importify'];

    if (productData.tags) {
      if (Array.isArray(productData.tags)) {
        tags.push(...productData.tags);
      } else if (typeof productData.tags === 'string') {
        tags.push(...productData.tags.split(',').map(t => t.trim()));
      }
    }

    return [...new Set(tags.filter(Boolean))].join(', ');
  }

  /**
   * Cartesian product for variant generation
   */
  _cartesian(arrays) {
    if (arrays.length === 0) return [];
    if (arrays.length === 1) return arrays[0].map(v => [v]);

    return arrays.reduce((acc, arr) => {
      const result = [];
      acc.forEach(existing => {
        arr.forEach(item => {
          result.push([...existing, item]);
        });
      });
      return result;
    }, [[]]);
  }

  /**
   * Generate random SKU
   */
  _generateSKU() {
    const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let sku = '';
    for (let i = 0; i < 4; i++) {
      sku += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return sku;
  }

  _getVendorName(source) {
    const vendors = {
      aliexpress: 'AliExpress',
      alibaba: 'Alibaba',
      temu: 'Temu',
    };
    return vendors[source] || source || 'Importify';
  }

  /**
   * Get a product by ID
   */
  async getProduct(productId) {
    const response = await axios.get(
      `${this.baseUrl}/products/${productId}.json`,
      { headers: this.headers }
    );
    return response.data.product;
  }

  /**
   * List products
   */
  async listProducts(params = {}) {
    const response = await axios.get(
      `${this.baseUrl}/products.json`,
      { headers: this.headers, params }
    );
    return response.data.products;
  }

  /**
   * Get shop info
   */
  async getShopInfo() {
    const response = await axios.get(
      `${this.baseUrl}/shop.json`,
      { headers: this.headers }
    );
    return response.data.shop;
  }
}

module.exports = ShopifyService;
