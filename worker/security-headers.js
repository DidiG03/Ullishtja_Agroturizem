// Same values as the /(.*) header rule in vercel.json and productionCsp in
// src/utils/securityHeaders.js. public/_headers applies these to asset
// responses. The Worker adds them only when a response it returns does not
// already have them (run_worker_first paths).

export const SECURITY_HEADERS = {
  'X-Frame-Options': 'SAMEORIGIN',
  'X-Content-Type-Options': 'nosniff',
  'X-XSS-Protection': '1; mode=block',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://www.google-analytics.com https://www.googleadservices.com https://googleads.g.doubleclick.net https://www.google.com https://va.vercel-scripts.com https://*.clerk.accounts.dev https://*.clerk.com https://clerk.com https://clerk.ullishtja-agroturizem.com; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: https: blob:; media-src 'self' blob: https:; connect-src 'self' https:; frame-src 'self' https://www.google.com https://td.doubleclick.net https://www.googletagmanager.com https://maps.google.com https://accounts.google.com https://challenges.cloudflare.com https://clerk.ullishtja-agroturizem.com https://*.clerk.com; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; upgrade-insecure-requests",
};
