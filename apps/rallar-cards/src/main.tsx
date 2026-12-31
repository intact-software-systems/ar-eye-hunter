import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';

import '@shared-react/game-catalogue/game-catalogue.css';
import '@shared-react/game-catalogue/guest-catalogue.css';
import './cards.css';

const HeartsEntry = lazy(() => import('./hearts-entry.tsx'));
const EightsEntry = lazy(() => import('./eights/eights-entry.tsx'));

createRoot(document.getElementById('root')!).render(
    <Suspense fallback={<main role="status">Loading cards…</main>}>
        {location.pathname === '/eights' ? <EightsEntry /> : <HeartsEntry />}
    </Suspense>
);
