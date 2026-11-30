export const ADBLOCK_EXEMPT_ROUTES = [
  '/',
  '/auth',
  '/wallet',
  '/report',
  '/privacy',
  '/contact',
  '/admin',
  '/uploader',
  '/about',
];

export function isAdBlockExemptPath(pathname = '/') {
  const normalized = (String(pathname || '/').replace(/\/+$/, '') || '/').toLowerCase();
  if (normalized === '/') return true;
  return ADBLOCK_EXEMPT_ROUTES.some(
    (route) => route !== '/' && (normalized === route || normalized.startsWith(`${route}/`))
  );
}
