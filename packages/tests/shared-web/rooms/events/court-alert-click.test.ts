import { expect, it } from 'vitest';

import { COURT_ALERT_OPENED, openCourtAlertClick } from '@shared-web/browser/rooms/events/court-alert-click.ts';
import type { CourtAlertMessage } from '@shared/api/room-events/court-alert-message.ts';

const scope = 'https://example.com/tables/';
const message: CourtAlertMessage = {
    type: 'rallar-court-ready',
    lobby: { applicationId: 'club', workspaceId: 'event', groupId: 'lobby' },
    offerRevision: 2,
    tag: 'a'.repeat(32)
};

function createAlertWindows() {
    const effects: string[] = [];
    const client = {
        url: scope,
        postMessage(value: string) {
            effects.push(value);
        },
        async focus() {
            effects.push('focused');
            return client;
        }
    };
    return {
        effects,
        windows: async () => [client],
        async openWindow(url: string) {
            effects.push(url);
            return null;
        }
    };
}

it.each([
    { failure: 'no storage', storage: undefined },
    {
        failure: 'blocked cache',
        storage: {
            async open(): Promise<never> {
                throw new DOMException('Blocked', 'SecurityError');
            }
        }
    },
    {
        failure: 'quota exceeded writing the offer',
        storage: {
            open: async () => ({
                match: async () => undefined,
                put: async () => {
                    throw new DOMException('Full', 'QuotaExceededError');
                },
                delete: async () => false
            })
        }
    }
])('opens exactly one scoped launch URL instead of signaling a stale cached offer with $failure', async ({ storage }) => {
    const browser = createAlertWindows();
    await openCourtAlertClick({ scope, message, storage, ...browser });

    expect(browser.effects).toEqual([scope + '#courtAlert=' + encodeURIComponent(JSON.stringify(message))]);
});

it('rejects injected navigation before opening any window even without storage', async () => {
    const browser = createAlertWindows();
    const injected = { ...message, url: 'https://unrelated.example' };
    await expect(openCourtAlertClick({ scope, message: injected, storage: undefined, ...browser })).rejects.toThrow();
    expect(browser.effects).toEqual([]);
});

it('surfaces unexpected cache errors without treating them as permission failures', async () => {
    const browser = createAlertWindows();
    const failure = new Error('Invalid cache request');
    const storage = {
        async open(): Promise<never> {
            throw failure;
        }
    };
    await expect(openCourtAlertClick({ scope, message, storage, ...browser })).rejects.toBe(failure);
    expect(browser.effects).toEqual([]);
});

it('signals and focuses the existing app after persisting the offer', async () => {
    const browser = createAlertWindows();
    const storage = {
        open: async () => ({
            match: async () => undefined,
            put: async () => {},
            delete: async () => false
        })
    };
    await openCourtAlertClick({ scope, message, storage, ...browser });
    expect(browser.effects).toEqual([COURT_ALERT_OPENED, 'focused']);
});
