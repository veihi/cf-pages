import { posts, site } from '../lib/content.js';

export function GET() {
  const paths = new Set(['/', '/archive.html', ...posts.map(post => post.url)]);
  const entries = Array.from(paths, path => {
    const url = new URL(path, site.url).href.replace(/&/g, '&amp;');
    return `  <url><loc>${url}</loc></url>`;
  });
  return new Response([
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries,
    '</urlset>',
  ].join('\n'), { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
}
