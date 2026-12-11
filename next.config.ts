import type { NextConfig } from "next";

const reportAssets = [
  './private/quarterly-research/*.html',
  './private/quarterly-research/source/*/季度内容包/*.json',
  './private/quarterly-research/source/*/季度内容包/demo.js',
  './private/quarterly-research/source/*/季度内容包/maps.js',
];

const nextConfig: NextConfig = {
  serverExternalPackages: ['ali-oss', '@resvg/resvg-js', 'pdfjs-dist'],
  outputFileTracingIncludes: {
    '/api/intelligence/query/**': ['./private/chart-fonts/*'],
    '/api/intelligence/pitch': ['./private/chart-fonts/*'],
    '/api/intelligence/pitch/**': ['./private/chart-fonts/*'],
    '/api/intelligence/pitch/workspace': reportAssets,
    '/api/intelligence/pitch/v2/**': reportAssets,
    '/api/intelligence/pitch/business': reportAssets,
    '/api/quarterly-research': ['./private/quarterly-research/*.html'],
    '/api/quarterly-research/v2': reportAssets,
    '/api/research/ai': reportAssets,
    '/api/v2/ai/chat': reportAssets,
  },
  async redirects() {
    return [
      { source: '/intelligence/pitch/studio-v2', destination: '/intelligence/pitch', permanent: false },
      { source: '/quarterly-research', destination: '/quarterly-research/compare?reader=classic', permanent: false },
      { source: '/occupier-insights', destination: '/occupier-insights/v2', permanent: false },
    ];
  },
  poweredByHeader: false,
  typescript: {
    ignoreBuildErrors: true,
  },

  // Bundle optimization: reduce client-side JS parse time
  experimental: {
    optimizePackageImports: [
      'echarts',
      'lucide-react',
      '@supabase/supabase-js',
    ],
  },
};

export default nextConfig;
