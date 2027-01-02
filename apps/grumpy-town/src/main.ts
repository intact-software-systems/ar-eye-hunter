import '@shared-web/browser/app-install/save-app-offer.css';
import { startSaveAppOffer } from '@shared-web/browser/app-install/start-save-app-offer.ts';
import { takeAccountInvitationCode } from '@shared-web/browser/auth/take-account-invitation-code.ts';

import './style.css';

const root = document.getElementById('app');
if (!root) {
    throw new Error('Application root is missing.');
}
startSaveAppOffer();
const lifetime = new AbortController();
let current: { stop(): void | Promise<void>; } | undefined;
let teardown: Promise<void> = import.meta.hot?.data.teardown ?? Promise.resolve();
let generation = 0;
if (location.pathname.replace(/\/$/, '') === `${import.meta.env.BASE_URL}guest`) {
    // Opening a replacement invitation in the same tab changes only the fragment.
    window.addEventListener('hashchange', () => location.reload(), { signal: lifetime.signal });
    void import('./online/open-guest-invitation.ts').then(({ openGuestInvitation }) => {
        if (!lifetime.signal.aborted) {
            return openGuestInvitation(root, lifetime.signal);
        }
    });
}
else {
    takeAccountInvitationCode();
    void openMode(root, 'solo');
}

async function openMode(element: HTMLElement, mode: 'solo' | 'online'): Promise<void> {
    const revision = ++generation;
    const previous = current;
    current = undefined;
    try {
        teardown = Promise.all([teardown, previous?.stop()]).then(() => {}).catch((error) => {
            console.warn('Online cleanup incomplete:', error instanceof Error ? error.message : 'Reconnect to retry.');
        });
        element.innerHTML = '<main class="loading"><h1>Opening Grumpy Town…</h1></main>';
        if (mode === 'solo') {
            const { PracticeApp } = await import('./practice-app.ts');
            if (!lifetime.signal.aborted && revision === generation) {
                current = new PracticeApp(element, () => void openMode(element, 'online'), () => void startPrivateGame(element));
            }
        }
        else {
            await teardown;
            if (!window.isSecureContext || !window.crypto?.subtle) {
                throw new Error(
                    'Play with friends needs a trusted HTTPS connection. Open the HTTPS phone-trial address. ' +
                    'On iPhone, its certificate must also be trusted. Solo play is still available.'
                );
            }
            if (typeof window.crypto.randomUUID !== 'function') {
                throw new Error(
                    'Update your browser or iOS to play with friends. This browser is missing a required ' +
                    'security feature. Solo play is still available.'
                );
            }
            const { OnlineLobby } = await import('./online/online-lobby.ts');
            if (!lifetime.signal.aborted && revision === generation) {
                current = new OnlineLobby(element, () => void openMode(element, 'solo'));
            }
        }
    }
    catch (error) {
        if (lifetime.signal.aborted || revision !== generation) {
            return;
        }
        element.innerHTML =
            `<main class="loading"><h1>Could not open the town.</h1><p id="error" role="alert"></p><a href="">${
                mode === 'online' ? 'Back to solo' : 'Try again'
            }</a></main>`;
        const message = element.querySelector('#error');
        if (message) {
            message.textContent = error instanceof Error ? error.message : 'Please use a browser with WebGL enabled.';
        }
    }
}

async function startPrivateGame(element: HTMLElement): Promise<void> {
    const revision = ++generation;
    await current?.stop();
    current = undefined;
    element.innerHTML = '<main class="loading"><h1>Starting a private game…</h1><p role="alert"></p></main>';
    try {
        const { createPrivateGame } = await import('./online/create-private-game.ts');
        if (lifetime.signal.aborted || revision !== generation) return;
        const url = await createPrivateGame(lifetime.signal);
        if (!lifetime.signal.aborted && revision === generation) location.replace(url);
    }
    catch {
        if (lifetime.signal.aborted || revision !== generation) return;
        element.querySelector('[role=alert]')!.textContent = 'Could not start the game. Try again.';
        const retry = document.createElement('button');
        retry.textContent = 'Start a game';
        retry.addEventListener('click', () => void startPrivateGame(element), { once: true, signal: lifetime.signal });
        element.querySelector('main')!.append(retry);
    }
}

function stopApplication(): void {
    lifetime.abort();
    generation += 1;
    teardown = Promise.all([teardown, current?.stop()]).then(() => {}).catch(() => {});
    current = undefined;
    if (import.meta.hot) {
        import.meta.hot.data.teardown = teardown;
    }
}
if (import.meta.hot) {
    import.meta.hot.dispose(stopApplication);
}
window.addEventListener('pagehide', stopApplication);
window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
        location.reload();
    }
});
