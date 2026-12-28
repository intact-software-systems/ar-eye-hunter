// @vitest-environment happy-dom

import { afterEach, expect, it } from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { TemporaryTownManagement } from '../../../apps/grumpy-town/src/online/temporary-town-management.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

const page = new AbortController();

afterEach(() => {
    document.body.replaceChildren();
});

it('keeps the focused button when only the leases of the town were renewed', () => {
    const town = createManagedTown(['manager', 'friend']);
    const { management, root } = openManagement(town);
    const remove = root.querySelector<HTMLButtonElement>('[data-action=remove]')!;
    remove.focus();

    management.observe({
        ...town,
        activeSessions: town.activeSessions.map((session) => ({
            ...session,
            lastHeartbeatAtEpochMs: session.lastHeartbeatAtEpochMs + 1_000,
            expiresAtEpochMs: session.expiresAtEpochMs + 1_000
        }))
    });

    expect(remove.isConnected).toBe(true);
    expect(document.activeElement).toBe(remove);
});

it('offers no handover to a friend whose session has gone', () => {
    const town = createManagedTown(['manager', 'friend']);
    const { management, root } = openManagement(town);
    const readActions = () => [...root.querySelectorAll<HTMLButtonElement>('li button')].map((it) => it.dataset.action);
    const before = readActions();

    management.observe({
        ...town,
        activeSessions: town.activeSessions.filter((session) => session.principalId !== 'friend')
    });

    expect({ before, after: readActions() }).toEqual({ before: ['remove', 'handover'], after: ['remove'] });
});

function createManagedTown(principalIds: readonly string[]): GroupSnapshot {
    const town = createGroupSnapshotFixture({
        applicationId: 'grumpy-town',
        workspaceId: 'default',
        groupId: 'market',
        sessionIds: principalIds
    });
    return { ...town, group: { ...town.group, temporaryPlayerRoom: true, ownerPrincipalId: 'manager' } };
}

function openManagement(town: GroupSnapshot) {
    const root = document.createElement('div');
    const dialog = document.createElement('dialog');
    const opener = document.createElement('button');
    const lobby = document.createElement('main');
    lobby.append(root);
    document.body.append(lobby, opener, dialog);
    const management = new TemporaryTownManagement({
        root,
        opener,
        dialog,
        browser: rallar,
        visit: {
            room: 'market',
            nickname: 'Grumpy Goose',
            access: {
                clientId: 'manager',
                sessionId: 'manager',
                accessToken: 'guest-token',
                issuedAtEpochMs: 0,
                expiresAtEpochMs: 60_000
            }
        },
        signal: page.signal
    }, town);
    return { management, root };
}
