export { auth as proxy } from '@/auth';

export const config = {
  matcher: ['/admin/:path*', '/vendor/:path*', '/rider/:path*', '/rep/:path*', '/warehouse/:path*'],
};
