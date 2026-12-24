import { Temporal } from '@js-temporal/polyfill';
import React from 'react';
import { createRoot } from 'react-dom/client';

import { startDefaultPageReloadAtSafePoint } from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { configureAuthSessionStorage } from '@shared/api/auth.ts';

import App from './app.tsx';
import { createDefaultArenaPageClock } from './game/arena-page-clock.ts';
import { ARENA_RALLAR_DEFAULTS } from './game/arena-rallar-defaults.ts';
import { ArenaTournamentsEnabled } from './game/tournament/arena-tournaments-enabled.ts';
import './styles.css';

(globalThis as { Temporal?: typeof Temporal; }).Temporal ??= Temporal;

const env = (import.meta as { env?: Record<string, string | undefined>; }).env ?? {};
const url = env['API_BASE_URL'];
if (url === undefined) {
    throw new Error('Missing API_BASE_URL');
}

const authStorage = env['VITE_RALLAR_AUTH_STORAGE'] ?? 'session';
if (authStorage === 'session' || authStorage === 'local') {
    configureAuthSessionStorage(authStorage);
}

rallar.configure({
    apiBaseUrl: url
});
rallar.setDefaults(ARENA_RALLAR_DEFAULTS);

// Subscribed before the app can connect: a signal is not stated again to a later subscriber.
const pageReload = startDefaultPageReloadAtSafePoint(rallar.pageReload);

const clock = createDefaultArenaPageClock(rallar);

const root = document.getElementById('root');
if (!root) {
    throw new Error('Missing root element.');
}

createRoot(root).render(
    <React.StrictMode>
        <ArenaTournamentsEnabled value={env['VITE_ARENA_TOURNAMENTS'] === 'true'}>
            <App pageReload={pageReload} clock={clock} />
        </ArenaTournamentsEnabled>
    </React.StrictMode>
);
