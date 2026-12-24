import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'RWKV Deep Research',
    short_name: 'RWKV',
    description: '基于 RWKV-7 G1n 13.3B 的深度研究工具。自动拆解复杂问题，并发检索网页，批量分析原文证据，生成带引用的中文研究报告，支持导出 PDF 和 Markdown。',
    start_url: '/rwkv',
    display: 'standalone',
    background_color: '#0a0a0a',
    theme_color: '#0a0a0a',
    icons: [
      {
        src: '/icon-50.png',
        sizes: '50x50',
        type: 'image/png' as const,
      },
      {
        src: '/icon-100.png',
        sizes: '100x100',
        type: 'image/png',
      },
      {
        src: '/icon.png',
        sizes: '440x440',
        type: 'image/png',
        purpose: 'any',
      },
    ],
  };
}
