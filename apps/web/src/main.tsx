import { initTheme } from '@hct/ui';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './styles.css';
import { installErrorCapture } from './feedback/errors.ts';
import { router } from './router.tsx';

// Light/dark: the saved choice, else the device, followed live (design tokens use the .dark class). index.html sets it before first paint.
initTheme();
// The last few errors in this tab, attached to a problem report if the person sends one.
installErrorCapture();

// Offline cache: when a deploy ships a new build, the new service worker takes over and this reloads the page onto it,
// instead of the cached old build showing until a second reload. Open tabs check for a new build every hour.
registerSW({
  immediate: true,
  onRegisteredSW: (_url, r) => {
    if (r) setInterval(() => r.update(), 60 * 60 * 1000);
  },
});

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: true, retry: 1 } } });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
