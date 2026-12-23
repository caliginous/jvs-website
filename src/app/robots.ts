import type { MetadataRoute } from 'next';
import { shouldBlockIndexing } from '@/lib/envPolicy';

export default function robots(): MetadataRoute.Robots {
  if (shouldBlockIndexing()) {
    return {
      rules: {
        userAgent: '*',
        disallow: '/',
      },
    };
  }

  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://jvs-vercel.vercel.app';
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: [],
    },
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
