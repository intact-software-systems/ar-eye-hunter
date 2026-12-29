import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';

import './cards.css';

const Entry = location.pathname === '/eights'
    ? lazy(() => import('./eights/eights-entry.tsx'))
    : lazy(() => import('./hearts-entry.tsx'));
createRoot(document.getElementById('root')!).render(
    <Suspense fallback={<main role="status">Loading cards…</main>}>
        <Entry />
    </Suspense>
);
