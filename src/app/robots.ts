import type { MetadataRoute } from 'next';

const BASE_URL = 'https://ratingpulse.co';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: [
          '/dashboard',
          '/dashboard/',
          '/admin',
          '/admin/',
          '/api/',
          '/sign-in',
          '/sign-up',
          '/login',
          '/signup',
          '/reset-password',
          '/auth/',
          '/onboarding',
          '/checkout/',
          '/demo',
          '/r/',
          '/rate',
          '/review',
        ],
      },
    ],
    sitemap: `${BASE_URL}/sitemap.xml`,
    host: BASE_URL,
  };
}
