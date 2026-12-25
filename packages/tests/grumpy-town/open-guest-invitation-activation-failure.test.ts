// @vitest-environment happy-dom

import { afterEach, expect, it, vi } from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';

import type { AdmittedGuestVisit } from '../../../apps/grumpy-town/src/online/guest-visit.ts';
import { openGuestInvitation } from '../../../apps/grumpy-town/src/online/open-guest-invitation.ts';
// The page loads the match on entry. Loaded here, that import does not count against the wait for the alert.
import '../../../apps/grumpy-town/src/online/open-guest-match.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

const VISIT: AdmittedGuestVisit = {
    room: 'market',
    nickname: 'Grumpy Goose',
    access: {
        clientId: 'guest-client',
        sessionId: 'guest-session',
        accessToken: 'guest-token',
        issuedAtEpochMs: Date.now(),
        expiresAtEpochMs: Date.now() + 60_000
    }
};

// The saved visit lives in the credential store, which needs IndexedDB; the town's snapshot comes from the server.
vi.mock(import('../../../apps/grumpy-town/src/online/guest-visit.ts'), async (importOriginal) => ({
    ...await importOriginal(),
    readGuestVisit: async () => VISIT
}));
vi.mock(import('@shared-web/browser/state-read/state-snapshot-http-api.ts'), async (importOriginal) => ({
    ...await importOriginal(),
    findStateGroup: async () =>
        createGroupSnapshotFixture({
            applicationId: 'grumpy-town',
            workspaceId: 'default',
            groupId: VISIT.room,
            sessionIds: [VISIT.access.sessionId]
        })
}));

afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
});

it('keeps the invitation page, with its retry, when the guest session cannot enter the tab', async () => {
    vi.spyOn(rallar.auth, 'activateGuest').mockRejectedValue(new Error('activation failed'));
    location.hash = `#room=${VISIT.room}`;
    const root = document.body.appendChild(document.createElement('div'));
    const page = new AbortController();

    await openGuestInvitation(root, page.signal);
    const join = root.querySelector<HTMLButtonElement>('#join');
    await vi.waitFor(() => expect(root.querySelector('[role=alert]')?.textContent).not.toBe(''));
    page.abort();

    expect({
        message: root.querySelector('[role=alert]')?.textContent,
        joinShown: join?.isConnected === true && !join.hidden,
        lobbyBuilt: root.querySelector('main.online') !== null
    }).toEqual({
        message: 'Could not reach your town. Try again.',
        joinShown: true,
        lobbyBuilt: false
    });
});
