import path from 'node:path';
import pkg from './package.json' with { type: 'json' };

const root = path.resolve(import.meta.dirname, '../..');

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  // Keep the mobile attachment control and desktop settings accessible.
  devIndicators: false,
  outputFileTracingRoot: root,
  transpilePackages: ['@rwkv-deepresearch/pdf'],
  images: {
    remotePatterns: [
      {
        hostname: 's2.googleusercontent.com',
      },
    ],
  },
  serverExternalPackages: [
    'pdfjs-dist',
    'undici',
    'playwright',
    'officeparser',
    'file-type',
  ],
  outputFileTracingIncludes: {
    '/api/**': [
      './node_modules/pdfjs-dist/package.json',
      './node_modules/pdfjs-dist/legacy/build/pdf.mjs',
      './node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs',
      './node_modules/pdfjs-dist/cmaps/**',
      './node_modules/pdfjs-dist/wasm/**',
      './node_modules/pdfjs-dist/standard_fonts/**',
    ],
  },
  env: {
    NEXT_PUBLIC_VERSION: pkg.version,
  },
  async rewrites() {
    const slidepilot = (process.env.SLIDEPILOT_URL || 'http://127.0.0.1:4321').replace(/\/+$/, '');
    const base = (process.env.SLIDEPILOT_BASE_PATH ?? '/ppt').trim().replace(/\/+$/, '');
    if (!base) return [];
    return [
      { source: base, destination: `${slidepilot}${base}` },
      { source: `${base}/:path*`, destination: `${slidepilot}${base}/:path*` },
    ];
  },
  turbopack: {
    root,
  },
};

export default nextConfig;
