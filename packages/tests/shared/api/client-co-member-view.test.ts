import { decodeClientCoMemberView, toClientCoMemberView } from '@shared/api/client-co-member-view.ts';
import type { ClientSnapshot } from '@shared/api/client-types.ts';
import { describe, expect, it } from 'vitest';
import { createClientSnapshot } from '../../shared-server/rallar-system/state-sync/http/rest-state-snapshot-read-test-fixtures.ts';

describe('client co-member view', () => {
    it('projects a snapshot onto exactly the eight co-member fields', () => {
        const snapshot = createOnlineSnapshot();

        const view = toClientCoMemberView(snapshot);

        expect(view).toStrictEqual({
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            principalId: 'alice',
            stateRevision: 7,
            username: 'alice',
            displayName: 'Alice',
            isOnline: true,
            lastSeenAtEpochMs: 1_700
        });
    });

    it('decodes its own projection', () => {
        const view = toClientCoMemberView(createOnlineSnapshot());

        expect(decodeClientCoMemberView(JSON.parse(JSON.stringify(view)))).toStrictEqual(view);
    });

    it('refuses a full snapshot and a view with any extra or missing key', () => {
        const view = toClientCoMemberView(createOnlineSnapshot());
        const { lastSeenAtEpochMs: _lastSeen, ...missing } = view;

        expect(() => decodeClientCoMemberView(createOnlineSnapshot())).toThrow(TypeError);
        expect(() => decodeClientCoMemberView({ ...view, avatarUrl: null })).toThrow(TypeError);
        expect(() => decodeClientCoMemberView(missing)).toThrow(TypeError);
    });

    it('refuses a view whose fields have the wrong type', () => {
        const view = toClientCoMemberView(createOnlineSnapshot());

        expect(() => decodeClientCoMemberView({ ...view, isOnline: 'yes' })).toThrow(TypeError);
        expect(() => decodeClientCoMemberView({ ...view, displayName: 7 })).toThrow(TypeError);
        expect(() => decodeClientCoMemberView({ ...view, stateRevision: -1 })).toThrow(TypeError);
        expect(() => decodeClientCoMemberView({ ...view, principalId: '' })).toThrow(TypeError);
        expect(decodeClientCoMemberView({ ...view, displayName: null, lastSeenAtEpochMs: null })).toMatchObject({
            displayName: null,
            lastSeenAtEpochMs: null
        });
    });
});

function createOnlineSnapshot(): ClientSnapshot {
    const snapshot = createClientSnapshot(7);
    return { ...snapshot, isOnline: true, activeSessionCount: 1, lastSeenAtEpochMs: 1_700 };
}
