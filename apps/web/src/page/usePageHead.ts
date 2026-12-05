import { useEffect } from 'react';

/** noindex for every house church page, and (optionally) an install manifest whose start_url is the page. */
export function usePageHead(slug: string, title: string) {
  useEffect(() => {
    const robots = document.createElement('meta');
    robots.name = 'robots';
    robots.content = 'noindex, nofollow';
    document.head.append(robots);
    const manifest = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    const original = manifest?.getAttribute('href');
    manifest?.setAttribute('href', `/api/page/${slug}/manifest.webmanifest`);
    const oldTitle = document.title;
    document.title = title;
    return () => {
      robots.remove();
      if (original) manifest?.setAttribute('href', original);
      document.title = oldTitle;
    };
  }, [slug, title]);
}
