const axios = require('axios');

/**
 * AI Content Generation Service
 * Supports: OpenAI, Claude (Anthropic), Gemini (Google), OpenRouter
 *
 * OpenRouter acts as a unified gateway - users can access Claude, GPT, Gemini,
 * Llama, Mistral, etc. all through a single API key.
 */

const PROVIDERS = {
  openai: {
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4o',
    models: ['gpt-4o', 'gpt-4o-mini', 'gpt-4-turbo', 'gpt-3.5-turbo'],
  },
  anthropic: {
    name: 'Anthropic (Claude)',
    baseUrl: 'https://api.anthropic.com/v1/messages',
    defaultModel: 'claude-sonnet-4-20250514',
    models: ['claude-opus-4-20250514', 'claude-sonnet-4-20250514', 'claude-haiku-4-5-20251001'],
  },
  gemini: {
    name: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
    defaultModel: 'gemini-1.5-pro',
    models: ['gemini-1.5-pro', 'gemini-1.5-flash', 'gemini-1.0-pro'],
  },
  openrouter: {
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
    defaultModel: 'anthropic/claude-sonnet-4-20250514',
    models: [
      'anthropic/claude-sonnet-4-20250514',
      'openai/gpt-4o',
      'google/gemini-pro-1.5',
      'meta-llama/llama-3.1-70b-instruct',
      'mistralai/mistral-large',
    ],
  },
};

class AIService {
  constructor(provider, apiKey, model = null) {
    if (!PROVIDERS[provider]) {
      throw new Error(`Unsupported AI provider: ${provider}. Supported: ${Object.keys(PROVIDERS).join(', ')}`);
    }
    this.provider = provider;
    this.apiKey = apiKey;
    this.model = model || PROVIDERS[provider].defaultModel;
    this.config = PROVIDERS[provider];
  }

  /**
   * Generate product title - SEO optimized
   */
  async generateTitle(originalTitle, keywords = []) {
    const prompt = `You are a Shopify product copywriter. Rewrite this product title to be SEO-friendly, professional, and compelling for an online store. Keep it under 70 characters.

Original title: "${originalTitle}"
${keywords.length > 0 ? `Target keywords: ${keywords.join(', ')}` : ''}

Return ONLY the new title, nothing else.`;

    return this._generate(prompt);
  }

  /**
   * Generate product description - HTML formatted for Shopify
   */
  async generateDescription(productInfo) {
    const prompt = `You are a Shopify product copywriter. Write a compelling, SEO-optimized product description in HTML format for a Shopify store.

Product info:
- Title: ${productInfo.title}
- Original Description: ${productInfo.description || 'N/A'}
- Price: $${productInfo.price || 'N/A'}
- Source: ${productInfo.source || 'N/A'}
${productInfo.variants?.length > 0 ? `- Variants: ${productInfo.variants.map(v => v.name).join(', ')}` : ''}

Requirements:
- Write in professional English
- Include a short catchy intro paragraph
- Use bullet points for key features/specs
- Add a "Why Choose This?" section
- End with a call-to-action
- Use <h3>, <p>, <ul>, <li>, <strong> HTML tags
- Do NOT include the title in the description
- Keep it between 150-300 words

Return ONLY the HTML content.`;

    return this._generate(prompt);
  }

  /**
   * Generate SEO tags
   */
  async generateTags(productInfo) {
    const prompt = `Generate 5-8 relevant Shopify product tags for this product. Tags should be comma-separated, lowercase, and helpful for search/filtering.

Product: ${productInfo.title}
Category: ${productInfo.productType || 'general'}
Description: ${(productInfo.description || '').substring(0, 200)}

Return ONLY comma-separated tags, nothing else.`;

    return this._generate(prompt);
  }

  /**
   * Generate complete product content (title + description + tags)
   */
  async generateFullContent(productInfo) {
    const prompt = `You are a professional Shopify product copywriter. Generate complete product content for an online store.

Product info:
- Original Title: ${productInfo.title}
- Original Description: ${(productInfo.description || '').substring(0, 500)}
- Price: $${productInfo.price || 'N/A'}
- Source: ${productInfo.source || 'N/A'}
${productInfo.variants?.length > 0 ? `- Variants: ${productInfo.variants.map(v => `${v.name}: ${v.value}`).join(', ')}` : ''}

Generate the following in JSON format:
{
  "title": "SEO-optimized title (under 70 chars)",
  "description": "HTML product description (150-300 words, use h3/p/ul/li/strong tags)",
  "tags": "comma-separated lowercase tags (5-8 tags)",
  "metaTitle": "SEO meta title (under 60 chars)",
  "metaDescription": "SEO meta description (under 155 chars)"
}

Requirements for description:
- Professional English
- Catchy intro paragraph
- Bullet points for features
- "Why Choose This?" section
- Call-to-action at the end

Return ONLY valid JSON.`;

    const result = await this._generate(prompt);

    try {
      // Extract JSON from response (handle markdown code blocks)
      const jsonMatch = result.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      }
      return JSON.parse(result);
    } catch {
      return {
        title: productInfo.title,
        description: result,
        tags: '',
        metaTitle: '',
        metaDescription: '',
      };
    }
  }

  /**
   * Custom prompt - user can write their own prompt
   */
  async customGenerate(prompt, productInfo) {
    const fullPrompt = `Context - Product info:
- Title: ${productInfo.title}
- Description: ${(productInfo.description || '').substring(0, 500)}
- Price: $${productInfo.price || 'N/A'}

User instruction: ${prompt}`;

    return this._generate(fullPrompt);
  }

  /**
   * Core generation method - routes to the correct provider
   */
  async _generate(prompt) {
    switch (this.provider) {
      case 'openai':
        return this._callOpenAI(prompt);
      case 'anthropic':
        return this._callAnthropic(prompt);
      case 'gemini':
        return this._callGemini(prompt);
      case 'openrouter':
        return this._callOpenRouter(prompt);
      default:
        throw new Error(`Provider ${this.provider} not implemented`);
    }
  }

  async _callOpenAI(prompt) {
    const response = await axios.post(
      this.config.baseUrl,
      {
        model: this.model,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 2000,
        temperature: 0.7,
      },
      {
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
      }
    );
    return response.data.choices[0].message.content.trim();
  }

  async _callAnthropic(prompt) {
    const response = await axios.post(
      this.config.baseUrl,
      {
        model: this.model,
        max_tokens: 2000,
        messages: [{ role: 'user', content: prompt }],
      },
      {
        headers: {
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
        },
      }
    );
    return response.data.content[0].text.trim();
  }

  async _callGemini(prompt) {
    const url = `${this.config.baseUrl}/${this.model}:generateContent?key=${this.apiKey}`;
    const response = await axios.post(
      url,
      {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          maxOutputTokens: 2000,
          temperature: 0.7,
        },
      },
      {
        headers: { 'Content-Type': 'application/json' },
      }
    );
    return response.data.candidates[0].content.parts[0].text.trim();
  }

  async _callOpenRouter(prompt) {
    const response = await axios.post(
      this.config.baseUrl,
      {
        model: this.model,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 2000,
        temperature: 0.7,
      },
      {
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://importify.app',
          'X-Title': 'Importify',
        },
      }
    );
    return response.data.choices[0].message.content.trim();
  }

  /**
   * Get available providers and their models
   */
  static getProviders() {
    return Object.entries(PROVIDERS).map(([key, val]) => ({
      id: key,
      name: val.name,
      defaultModel: val.defaultModel,
      models: val.models,
    }));
  }
}

module.exports = AIService;
