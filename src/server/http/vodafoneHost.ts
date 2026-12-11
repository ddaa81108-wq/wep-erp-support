import type { IncomingMessage, ServerResponse } from 'node:http';

const customerHost = 'cash.vip2100.com';
export function isVodafoneHost(request: IncomingMessage) {
  return request.headers.host?.toLowerCase() === customerHost;
}
const customerEndpoints = new Set([
  '/api/health', '/api/setup/status', '/api/me', '/api/auth/login',
  '/api/auth/csrf', '/api/auth/logout', '/api/auth/change-password', '/api/auth/mfa/verify',
]);

export function routeVodafoneHost(request: IncomingMessage, response: ServerResponse, url: URL) {
  const navigation = request.method === 'GET' || request.method === 'HEAD';
  const portalPath = url.pathname === '/vodafone' || url.pathname === '/vodafone/';
  if (request.headers.host?.toLowerCase() === 'vip2100.com' && navigation && portalPath) {
    response.writeHead(302, {
      Location: `https://${customerHost}/vodafone${url.search}`,
      'Cache-Control': 'no-store',
    });
    response.end();
    return true;
  }
  if (!isVodafoneHost(request)) return false;

  if (url.pathname.startsWith('/api/')) {
    const portalApi = url.pathname.startsWith('/api/vodafone/')
      && !url.pathname.startsWith('/api/vodafone/admin/');
    if (portalApi || customerEndpoints.has(url.pathname)) return false;
  } else if (navigation) {
    if (portalPath || url.pathname.startsWith('/assets/')) return false;
    if (url.pathname === '/') {
      response.writeHead(302, { Location: '/vodafone' + url.search, 'Cache-Control': 'no-store' });
      response.end();
      return true;
    }
  }
  response.writeHead(404, { 'Cache-Control': 'no-store' });
  response.end();
  return true;
}
