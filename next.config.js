/** @type {import('next').NextConfig} */
const resolvedSiteUrl =
  process.env.NEXT_PUBLIC_SITE_URL
  || (process.env.NEXT_PUBLIC_VERCEL_URL
    ? `https://${process.env.NEXT_PUBLIC_VERCEL_URL}`
    : undefined);

function resolveBuildVercelEnv() {
  const serverEnv = (process.env.VERCEL_ENV || '').trim().toLowerCase();
  const publicEnv = (process.env.NEXT_PUBLIC_VERCEL_ENV || '').trim().toLowerCase();
  const known = new Set(['production', 'preview', 'development']);
  if (serverEnv && !known.has(serverEnv)) return 'unknown';
  if (publicEnv && !known.has(publicEnv)) return 'unknown';
  if (serverEnv && publicEnv && serverEnv !== publicEnv) return 'unknown';
  if (serverEnv) return serverEnv;
  // Never promote a hosted build to production solely from NEXT_PUBLIC_VERCEL_ENV.
  if (process.env.VERCEL === '1') return 'unknown';
  if (publicEnv === 'preview') return 'preview';
  return '';
}

const resolvedBuildVercelEnv = resolveBuildVercelEnv();
const resolvedBuildIsHosted = process.env.VERCEL === '1' ? '1' : '';

const nextConfig = {
  trailingSlash: false,
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: '**.vercel-storage.com' },
      { protocol: 'https', hostname: 'cdn.sanity.io' },
      { protocol: 'https', hostname: '**.sanity.io' },
      { protocol: 'https', hostname: '**.jvs.org.uk' },
      { protocol: 'https', hostname: 'tickets.jvs.org.uk' },
      { protocol: 'https', hostname: 'backend.jvs.org.uk' },
      { protocol: 'https', hostname: 'secure.gravatar.com' },
      { protocol: 'https', hostname: 'i0.wp.com' },
    ],
  },
  // Surface lint + type errors in CI when CI=1, so broken builds don't ship.
  // Set `SKIP_BUILD_CHECKS=1` locally if you need to iterate quickly.
  eslint: {
    ignoreDuringBuilds: process.env.SKIP_BUILD_CHECKS === '1',
  },
  typescript: {
    ignoreBuildErrors: process.env.SKIP_BUILD_CHECKS === '1',
  },
  env: {
    NEXT_PUBLIC_SITE_URL: resolvedSiteUrl,
    NEXT_PUBLIC_VERCEL_ENV: resolvedBuildVercelEnv,
    JVS_BUILD_VERCEL_ENV: resolvedBuildVercelEnv,
    JVS_BUILD_IS_HOSTED: resolvedBuildIsHosted,
  },
};

module.exports = {
  ...nextConfig,
  async redirects() {
    return [
      // Legacy year/month/day permalinks -> articles
      {
        source: '/:year(\\d{4})/:month(\\d{1,2})/:day(\\d{1,2})/:slug/',
        destination: '/articles/:slug/',
        permanent: true,
      },
      // Legacy year/month permalinks -> articles
      {
        source: '/:year(\\d{4})/:month(\\d{1,2})/:slug/',
        destination: '/articles/:slug/',
        permanent: true,
      },
      // Legacy recipe singular base -> recipes
      {
        source: '/recipe/:slug/',
        destination: '/recipes/:slug/',
        permanent: true,
      },
      // Legacy recipe-view URLs -> recipes  
      {
        source: '/recipe-view/:slug/',
        destination: '/recipes/:slug/',
        permanent: true,
      },
      // Legacy recipe-view URLs without trailing slash -> recipes
      {
        source: '/recipe-view/:slug',
        destination: '/recipes/:slug/',
        permanent: true,
      },
      // Common category/tag paths -> filterable listings
      {
        source: '/category/:path*',
        destination: '/articles/?category=:path*',
        permanent: true,
      },
      {
        source: '/tag/:path*',
        destination: '/articles/?tag=:path*',
        permanent: true,
      },
      {
        source: '/recipes-category/:path*',
        destination: '/recipes/?category=:path*',
        permanent: true,
      },
      {
        source: '/recipes-tag/:path*',
        destination: '/recipes/?tag=:path*',
        permanent: true,
      },
      // Legacy magazine slugs "jvs-mag-online-..." -> "jvs-mag-...".
      // A source that ends in "/" never matches while trailingSlash is false,
      // because Next strips the slash first. path-to-regexp 6.3 also rejects
      // ":rest*" in this position.
      {
        source: '/magazine/jvs-mag-online-:rest',
        destination: '/magazine/jvs-mag-:rest',
        permanent: true,
      },
      {
        source: '/magazine/:legacy(jvs.*magonline-:n)/',
        destination: '/magazine/:legacy/',
        permanent: true,
      },
    ];
  },
};
