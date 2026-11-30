import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/site';

// Dashboard HR & Mode Developer privat: tidak boleh dirayapi. Situs publik terbuka untuk semua, termasuk crawler AI (GEO).
const PRIVATE = ['/login', '/register', '/forgot-password', '/invite', '/workspace', '/company', '/schedule', '/leaves', '/payroll', '/billing', '/attendance', '/employees', '/settings', '/dev'];
const AI_CRAWLERS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'PerplexityBot',
  'Perplexity-User',
  'Google-Extended',
  'Applebot-Extended',
  'CCBot',
  'Bingbot',
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: '*', allow: '/', disallow: PRIVATE },
      { userAgent: AI_CRAWLERS, allow: '/', disallow: PRIVATE },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
