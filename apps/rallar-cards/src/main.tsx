import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';

import '@shared-react/game-catalogue/game-catalogue.css';
import '@shared-react/game-catalogue/guest-catalogue.css';
import './cards.css';

const eightsEnabled = import.meta.env.VITE_CARDS_EIGHTS === 'true' ||
    (import.meta.env.VITE_CARDS_EIGHTS === undefined && import.meta.env.DEV);
const HeartsEntry = lazy(() => import('./hearts-entry.tsx'));
const EightsEntry = eightsEnabled ? lazy(() => import('./eights/eights-entry.tsx')) : undefined;

createRoot(document.getElementById('root')!).render(
    <Suspense fallback={<main role="status">Loading cards…</main>}>
        {location.pathname !== '/eights'
            ? <HeartsEntry eightsEnabled={eightsEnabled} />
            : EightsEntry
            ? <EightsEntry />
            : (
                <main role="alert">
                    Crazy Eights is unavailable. <a href="/">Hearts</a>
                </main>
            )}
    </Suspense>
);
