import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import type { RoomDirectorOperations } from '@shared-web/browser/director/room-director-operations.ts';
import type { RoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import { createRoomSnapshot, resetRoomWorkflowTestRuntime } from './room-workflow-test-runtime.ts';

const room = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const state: RoomDirectorSuccession = {
    revision: 1,
    reconnectWindowMs: 30000,
    deputyWindowMs: 30000,
    deputyPrincipalId: 'player',
    directorLeaseExpiresAtEpochMs: null,
    spectatorDirectorEpoch: null,
    loss: null
};
const policy = { operation: 'configure', expectedDirectorEpoch: 0, expectedRevision: 0, deputyPrincipalId: 'player' } as const;
installFakeBroadcastChannelPerTest();
beforeEach(() => {
    resetRoomWorkflowTestRuntime();
    configureApiClient({ apiBaseUrl: '' });
});
afterEach(() => vi.unstubAllGlobals());

function response(metadata: object, revision = 1) {
    const snapshot = createRoomSnapshot(room.groupId, ['session-1']);
    return Response.json({
        ...snapshot,
        causalRevision: { ...snapshot.causalRevision, groupRevision: revision },
        group: { ...snapshot.group, snapshotVersion: revision, metadata }
    }, {
        headers: {
            'cache-control': 'no-store',
            'rallar-state-source': 'durable',
            'rallar-group-revision': String(revision),
            'rallar-presence-revision': '1'
        }
    });
}

it('writes the captured policy revision to the appointment route and verifies an acknowledgement', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    const api = createRallarFacade().rooms;
    const requestId = 'director-policy-00000001';
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
        expect(url).toBe('/api/state/apps/app-1/workspaces/workspace-1/groups/room-1/director/appoint/requests/' + requestId);
        expect(JSON.parse(String(init.body))).toEqual({ actorPrincipalId: 'principal-1', actorSessionId: 'session-1', succession: policy });
        return response({ rallarDirectorSuccession: state });
    });
    vi.stubGlobal('fetch', fetch);
    await expect(api.changeDirector(room, policy, requestId)).resolves.toMatchObject({ appointment: null, succession: state });
    fetch.mockImplementationOnce(async () => response({}));
    await expect(api.changeDirector(room, policy, requestId)).rejects.toThrow(/acknowledge/i);
});

it('recovers durable director policy on foreground without issuing idle reads or claiming automatically', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    const { rooms, ws } = createRallarFacade();
    vi.spyOn(ws, 'status').mockReturnValue({ ...ws.status(), isOpen: true });
    const page = new EventTarget();
    vi.stubGlobal('window', page);
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
    vi.stubGlobal('navigator', { onLine: true });
    let stored = state;
    const methods: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        methods.push(init.method ?? 'GET');
        return response({ rallarDirectorSuccession: stored }, stored.revision);
    });
    const observed: RoomDirectorOperations.Observation[] = [];
    const stop = rooms.watchDirector(room, (observation) => observed.push(observation));
    try {
        await vi.waitFor(() => expect(observed.at(-1)).toMatchObject({ status: 'current', value: { succession: state } }));
        expect(methods).toEqual(['GET']);
        methods.length = 0;
        vi.useFakeTimers();
        await vi.advanceTimersByTimeAsync(300000);
        expect(methods).toEqual([]);
        vi.useRealTimers();
        page.dispatchEvent(new Event('pagehide'));
        stored = { ...state, revision: 2, deputyPrincipalId: 'replacement' };
        page.dispatchEvent(new Event('pageshow'));
        await vi.waitFor(() => expect(observed.at(-1)).toMatchObject({ status: 'current', value: { succession: stored } }));
        expect(methods).toEqual(['GET']);
    }
    finally {
        vi.useRealTimers();
        stop();
    }
});

it('submits a player claim for the captured epoch and verifies the winning session', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    const rooms = createRallarFacade().rooms;
    const claim = { operation: 'claim-player', expectedDirectorEpoch: 7 } as const;
    const requestId = 'player-claim-00000001';
    const appointment = {
        version: 1,
        mode: 'appointed-spa',
        epoch: 8,
        sessionId: 'session-1',
        principalId: 'principal-1',
        appointedAtEpochMs: 123,
        heartbeatTtlMs: 5000
    };
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
        expect(JSON.parse(String(init.body))).toEqual({ actorPrincipalId: 'principal-1', actorSessionId: 'session-1', succession: claim });
        return response({ rallarDirector: appointment, rallarDirectorSuccession: state });
    });
    vi.stubGlobal('fetch', fetch);
    await expect(rooms.changeDirector(room, claim, requestId)).resolves.toMatchObject({ appointment: { epoch: 8, sessionId: 'session-1' } });
    fetch.mockImplementationOnce(async () => response({ rallarDirector: { ...appointment, sessionId: 'other' }, rallarDirectorSuccession: state }));
    await expect(rooms.changeDirector(room, claim, requestId)).rejects.toThrow(/acknowledge/i);
});

it('binds a document generation and its recovery checkpoint to one director appointment', async () => {
    const { rooms } = (await import('@shared-web/browser/rallar.ts')).createRallarFacade();
    const advance = { expectedGeneration: 3, expectedDirectorEpoch: 7, checkpoint: { page: 5 } };
    const requestId = 'advance-documents-00000001';
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
        expect(url).toContain('/groups/room-1/requests/' + requestId);
        expect(JSON.parse(String(init.body))).toEqual({
            actorPrincipalId: 'principal-1', actorSessionId: 'session-1', roomDocumentAdvance: advance
        });
        return response({ roomDocumentGeneration: 4, roomDocumentCheckpoint: { page: 5 } });
    }));
    await expect(rooms.advanceDocumentGeneration(room, advance, { requestId })).resolves.toBe(4);
});

it('refuses oversized checkpoints before issuing a request and checks the server acknowledgment', async () => {
    const { rooms } = (await import('@shared-web/browser/rallar.ts')).createRallarFacade();
    const fetch = vi.fn(async () => response({ roomDocumentGeneration: 1, roomDocumentCheckpoint: 'different' }));
    vi.stubGlobal('fetch', fetch);
    const advance = { expectedGeneration: 0, expectedDirectorEpoch: 1, checkpoint: '字'.repeat(6000) };
    await expect(rooms.advanceDocumentGeneration(room, advance)).rejects.toThrow(/16 KiB/);
    expect(fetch).not.toHaveBeenCalled();
    await expect(rooms.advanceDocumentGeneration(room, { ...advance, checkpoint: null })).rejects.toThrow(/acknowledge/);
});
