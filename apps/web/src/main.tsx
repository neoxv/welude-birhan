import './no-eval.ts';
import '@fontsource-variable/noto-sans';
import '@fontsource-variable/noto-sans-ethiopic';
import '@fontsource-variable/noto-serif';
import '@fontsource-variable/noto-serif-ethiopic';
import './styles/tokens.css';
import './styles/base.css';
import './i18n.ts';
import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';
import { queryClient } from './app/query-client.ts';
import { router } from './app/router.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
