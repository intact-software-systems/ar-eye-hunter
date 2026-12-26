import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

// First: its auth mock must be in place before a shared-web module binds the page's tab session (D1135).
import {
    createRoomSnapshot,
    getRoomWorkflowMocks,
    holdRelayLayout,
    notifyCacheListeners,
    publishRoomSnapshots,
    resetRoomWorkflowTestRuntime,
    seedRoomSnapshots,
    toArchivedRoomSnapshot
} from '../room-workflow-test-runtime.ts';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import type { RallarFacade } from '@shared-web/browser/rallar-facade-contract.ts';
import { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { BROWSER_STATE_CACHE_TTL_MS } from '@shared-web/browser/state-cache/initialise-browser-cache-repositories.ts';
import { removeMissingRoomSnapshot } from '@shared-web/browser/state-read/reconciliation.ts';
import { newALRoute, newALUntargetedMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import { requireRecord } from '@shared/api/exact-object-decoding.ts';
import type { GroupPresenceSession, GroupSnapshot } from '@shared/api/group-types.ts';
import type { GroupMove } from '@shared/api/mutation/group-move.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { defaultRepositoryManager } from '@shared/cache/defaultRepositoryManager.ts';
import { toResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import {
    configureGroupStateSnapshotRepository,
    findGroupStateSnapshotByRef,
    groupStateSnapshotRepositoryToken
} from '@shared/repository/group-state-snapshots-repository.ts';
import { Either } from '@shared/resilience/Either.ts';
import { CONNECTION_REPLACED_CLOSE } from '@shared/websocket/is-connection-replaced-close.ts';
import type { WebSocketClientCallbacks } from '@shared/websocket/json-web-socket-client.ts';

import { installFakeBroadcastChannelPerTest } from '../../data/rallar-data-test-runtime.ts';

const runtime = getRoomWorkflowMocks();
const scope = { applicationId: 'app-1', workspaceId: 'workspace-1' };

installFakeBroadcastChannelPerTest();

const MOVE: GroupMove = {
    moveId: 'move-1',
    source: { ...scope, groupId: 'a' },
    destination: { ...scope, groupId: 'b' },
    organizerSessionId: 'session-1',
    participants: [{
        principalId: 'principal-1',
        sessionId: 'session-1',
        generationId: 'generation-session-1',
        generationVersion: 100,
        confirmedAtEpochMs: 110,
        arrivedAtEpochMs: null
    }],
    createdAtEpochMs: 100,
    expiresAtEpochMs: 120100,
    completedAtEpochMs: 120,
    status: 'committed',
    reason: null,
    admissionFailure: null
};

const SWITCHES: readonly Readonly<{ name: string; keepsMembership: boolean; run: (page: RallarFacade) => Promise<object>; }>[] = [
    { name: 'join', keepsMembership: false, run: async (page) => await page.rooms.join('b', { scope }) },
    {
        name: 'join keeping the membership',
        keepsMembership: true,
        run: async (page) => await page.rooms.join('b', { scope, preserveCurrentMembership: true })
    },
    {
        name: 'create and switch',
        keepsMembership: false,
        run: async (page) => await page.rooms.createAndSwitch({ displayName: 'b', groupId: 'b', scope })
    },
    { name: 'quick join', keepsMembership: false, run: async (page) => await page.rooms.quickJoin({ scope }) },
    { name: 'move', keepsMembership: true, run: async (page) => await page.rooms.activateMove(MOVE) }
];

describe('the rooms a page returns to when its socket is replaced', { timeout: 20_000 }, () => {
    let server: RoomServer;

    beforeEach(async () => {
        resetRoomWorkflowTestRuntime();
        configureApiClient({ apiBaseUrl: '' });
        const actual = await vi.importActual<typeof import('@shared-web/browser/rooms/room-group-state-workflows.ts')>(
            '@shared-web/browser/rooms/room-group-state-workflows.ts'
        );
        const membership = await vi.importActual<typeof import('@shared-web/browser/rooms/room-membership-group-state-workflows.ts')>(
            '@shared-web/browser/rooms/room-membership-group-state-workflows.ts'
        );
        runtime.joinStateGroup.mockImplementation(actual.joinStateGroup);
        runtime.leaveStateGroup.mockImplementation(actual.leaveStateGroup);
        runtime.createAndJoinStateGroup.mockImplementation(actual.createAndJoinStateGroup);
        runtime.acceptStateGroupInvite.mockImplementation(membership.acceptStateGroupInvite);
        server = new RoomServer();
        vi.stubGlobal('fetch', async (url: RequestInfo | URL, init?: RequestInit) => await server.answer(String(url), init));
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('returns to every room it joined and to one it only accepted an invite to', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        await page.rooms.join('b', { scope, leaveCurrent: false });
        await page.rooms.acceptInvite('invited', { scope });
        await expectRestored(server, page, ['a', 'b', 'invited']);
    });

    it.each([
        ['a default leave', async (page: RallarFacade) => await page.rooms.leave()],
        ['a leave that keeps the current room', async (page: RallarFacade) => await page.rooms.leave({ roomId: 'b', scope, clearCurrent: false })],
        ['a leave by room id', async (page: RallarFacade) => await page.rooms.leave('b')]
    ])('does not return to a room after %s', async (_name, leave) => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        await page.rooms.join('b', { scope, leaveCurrent: false });
        await leave(page);
        await expectRestored(server, page, ['a']);
    });

    it.each([false, true])('does not return to the room a switch left, its membership kept: %s', async (preserveCurrentMembership) => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        await page.rooms.join('b', { scope, preserveCurrentMembership });
        await expectRestored(server, page, ['b']);
    });

    it('does not return to rooms of an earlier session', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        runtime.readSession.mockReturnValue({ ...runtime.session, sessionId: 'another' });
        server.dropSocket();
        server.reopenSocket();
        await settle();
        expect(server.requestsSinceDrop()).toEqual([]);
    });

    it.each(
        [
            ['returns to its rooms and its selection', false, ['PUT a', 'PUT b']],
            ['stays out of its rooms when the application disconnected meanwhile', true, []]
        ] as const
    )('after an outage ended its connection, %s', async (_name, disconnects, writes) => {
        const page = await openPage(server);
        await page.rooms.join('b', { scope });
        await page.rooms.join('a', { scope, leaveCurrent: false });
        server.dropSocket();
        await runtime.serverClocks.at(-1)?.close(new Error('Remote clock observation has expired.'));
        if (disconnects) {
            await page.disconnect();
        }
        await page.connect();
        server.reopenSocket();
        await settle();
        expect(server.requestsSinceDrop().filter((request) => request.startsWith('PUT')).sort()).toEqual(writes);
        expect(page.rooms.selected()?.groupId).toBe(disconnects ? undefined : 'a');
        expect(page.rooms.current()?.group.groupId).toBe(disconnects ? undefined : 'a');
    });

    it('does not return to a room it switched away from while that room was still being restored', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        server.fail('a', 503);
        server.dropSocket();
        server.reopenSocket();
        await vi.waitFor(() => expect(server.requestsSinceDrop()).toContain('GET a'), 8_000);
        await expect(page.rooms.join('b', { scope })).rejects.toMatchObject({ name: 'RallarRoomSwitchPartialFailureError' });
        server.fail('a', undefined);
        await expectRestored(server, page, ['b']);
    });

    it.each(['join', 'create and switch'] as const)('does not return to a room whose leave failed during a %s', async (change) => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope, maxAttempts: 1 });
        server.fail('a', 503);
        const switching = change === 'join'
            ? page.rooms.join('b', { scope, maxAttempts: 1 })
            : page.rooms.createAndSwitch({ displayName: 'b', groupId: 'b', scope, maxAttempts: 1 });
        await expect(switching).rejects.toMatchObject({
            name: 'RallarRoomSwitchPartialFailureError'
        });
        server.fail('a', undefined);
        await expectRestored(server, page, ['b']);
    });

    it('names the room, and keeps it as the one a reload enters, for as long as the return takes', async () => {
        const page = await openPage(server);
        const entry = createRoomEntry(page);
        onTestFinished(() => entry.stop());
        entry.start();
        await page.rooms.join('a', { scope });
        expect(entry.getState().status).toBe('entered');
        const named = new Set<string | undefined>();
        onTestFinished(page.rooms.onChange((state) => void named.add(state.currentRoomRef?.groupId)));
        server.fail('a', 503);

        server.dropSocket();
        await publishRoomSnapshots([server.snapshot('a')]);
        await settle();
        server.reopenSocket();
        await vi.waitFor(() => expect(server.requestsSinceDrop()).toContain('GET a'));
        server.fail('a', undefined);
        await vi.waitFor(() => expect(server.isPresent('a')).toBe(true), 8_000);
        await settle();

        expect([...named]).toEqual(['a']);
        expect(entry.getState()).toMatchObject({ status: 'entered', destination: { roomRef: { groupId: 'a' } } });
    });

    it('names no room once the server refuses its presence there, until a later return succeeds', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        const statuses: string[] = [];
        onTestFinished(page.rooms.onPresenceRestore((event) => void statuses.push(event.status)));
        const named: (string | undefined)[] = [];
        onTestFinished(page.rooms.onChange((state) => void named.push(state.currentRoomRef?.groupId)));
        server.refusePresence('a', true);

        server.dropSocket();
        server.reopenSocket();
        await vi.waitFor(() => expect(statuses).toEqual(['failed']));

        expect(named.at(-1)).toBeUndefined();
        expect(page.rooms.current()).toBeUndefined();
        expect(page.rooms.selected()?.groupId).toBe('a');

        server.refusePresence('a', false);
        await expectRestored(server, page, ['a']);
        expect(page.rooms.current()?.group.groupId).toBe('a');
        server.dropSocket();
        expect(page.rooms.current()?.group.groupId).toBe('a');
    });

    it.each([
        { name: 'its presence', refuse: (served: RoomServer) => served.refusePresence('a', true), status: 'failed' },
        { name: 'the room', refuse: (served: RoomServer) => served.fail('a', 403), status: 'ended' }
    ])('names no room once the server refuses $name, though the page last saw itself listed there', async ({ refuse, status }) => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        const listed = server.snapshot('a');
        const statuses: string[] = [];
        onTestFinished(page.rooms.onPresenceRestore((event) => void statuses.push(event.status)));
        refuse(server);

        server.dropSocket();
        seedRoomSnapshots([listed]);
        server.reopenSocket();
        await vi.waitFor(() => expect(statuses).toEqual([status]));

        expect(page.rooms.current()).toBeUndefined();
    });

    it('keeps naming the room when its return fails without the server refusing it', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        const statuses: string[] = [];
        onTestFinished(page.rooms.onPresenceRestore((event) => void statuses.push(event.status)));
        server.garble('a');

        server.dropSocket();
        server.reopenSocket();
        await vi.waitFor(() => expect(statuses).toEqual(['failed']));

        expect(page.rooms.current()?.group.groupId).toBe('a');
    });

    it.each([
        { name: 'joins it', enter: async (page: RallarFacade) => void await page.rooms.join('a', { scope }) },
        { name: 'accepts an invite to it', enter: async (page: RallarFacade) => void await page.rooms.acceptInvite('a', { scope }) }
    ])('keeps naming a room that once refused it through the next outage when the player $name again', async ({ enter }) => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        const statuses: string[] = [];
        onTestFinished(page.rooms.onPresenceRestore((event) => void statuses.push(event.status)));
        server.refusePresence('a', true);
        server.dropSocket();
        server.reopenSocket();
        await vi.waitFor(() => expect(statuses).toEqual(['failed']));
        server.refusePresence('a', false);

        await enter(page);
        expect(page.rooms.current()?.group.groupId).toBe('a');
        server.dropSocket();

        expect(page.rooms.current()?.group.groupId).toBe('a');
    });

    it('tells the app that it is in the room again when it accepts an invite there after a refusal', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        const statuses: string[] = [];
        onTestFinished(page.rooms.onPresenceRestore((event) => void statuses.push(event.status)));
        server.refusePresence('a', true);
        server.dropSocket();
        server.reopenSocket();
        await vi.waitFor(() => expect(statuses).toEqual(['failed']));
        server.refusePresence('a', false);
        const named: (string | undefined)[] = [];
        onTestFinished(page.rooms.onChange((state) => void named.push(state.currentRoomRef?.groupId)));

        await page.rooms.acceptInvite('a', { scope });

        expect(named.at(0)).toBeUndefined();
        expect(named.at(-1)).toBe('a');
    });

    it('tells the app so too when the page created the room and its last snapshot there listed it', async () => {
        const page = await openPage(server);
        await page.rooms.createAndSwitch({ displayName: 'a', groupId: 'a', scope });
        const listed = server.snapshot('a');
        const statuses: string[] = [];
        onTestFinished(page.rooms.onPresenceRestore((event) => void statuses.push(event.status)));
        server.refusePresence('a', true);
        server.dropSocket();
        seedRoomSnapshots([listed]);
        server.reopenSocket();
        await vi.waitFor(() => expect(statuses).toEqual(['failed']));
        server.refusePresence('a', false);
        const named: (string | undefined)[] = [];
        onTestFinished(page.rooms.onChange((state) => void named.push(state.currentRoomRef?.groupId)));

        await page.rooms.acceptInvite('a', { scope });

        expect(named.at(0)).toBeUndefined();
        expect(named.at(-1)).toBe('a');
    });

    it('is out of a room whose server refuses the leave and keeps it a member, and can end that membership by naming the room', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        server.refuseDeparture('a', true);
        await expect(page.rooms.leave()).rejects.toMatchObject({ status: 403 });
        expect([server.isMember('a'), server.isPresent('a')]).toEqual([true, false]);
        expect(page.rooms.current()).toBeUndefined();

        await publishRoomSnapshots([server.snapshot('a')]);

        expect(page.rooms.current()).toBeUndefined();
        server.refuseDeparture('a', false);
        await page.rooms.leave({ roomId: 'a', scope });
        expect(server.isMember('a')).toBe(false);
    });

    it.each([
        { clearCurrent: true, selected: undefined },
        { clearCurrent: false, selected: 'a' }
    ])('does not return to a room whose server refused the leave (clearCurrent $clearCurrent)', async ({ clearCurrent, selected }) => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        server.refuseDeparture('a', true);
        await expect(page.rooms.leave({ roomId: 'a', scope, clearCurrent })).rejects.toMatchObject({ status: 403 });

        expect(page.rooms.selected()?.groupId).toBe(selected);
        await expectRestored(server, page, []);
        expect(page.rooms.current()).toBeUndefined();
    });

    it('tells the app once that it is in no room when the server refuses the leave of one it is on its way back to', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        server.dropSocket();
        server.refuseDeparture('a', true);
        const named = recordNamedRooms(page);

        await expect(page.rooms.leave()).rejects.toMatchObject({ status: 403 });

        expect(named).toEqual(['a', undefined]);
        server.reopenSocket();
        await settle();
        expect(server.presentRooms()).toEqual([]);
    });

    it.each(SWITCHES.filter((change) => !change.keepsMembership))(
        'enters the next room with a $name without leaving again the one whose server refused that',
        async ({ run }) => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            server.refuseDeparture('a', true);
            await expect(page.rooms.leave()).rejects.toMatchObject({ status: 403 });
            const before = server.requestsSinceDrop().length;

            await run(page);

            expect(page.rooms.current()?.group.groupId).toBe('b');
            expect(server.requestsSinceDrop().slice(before).filter((request) => request.endsWith(' a'))).toEqual([]);
        }
    );

    it('names no room once it withdrew its presence, though the answer to that was lost', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        server.loseDisconnectAnswers();
        await expect(page.rooms.leave({ timeoutMs: 1_000 })).rejects.toThrow();
        expect([server.isMember('a'), server.isPresent('a')]).toEqual([true, false]);

        await publishRoomSnapshots([server.snapshot('a')]);

        expect(page.rooms.current()).toBeUndefined();
    });

    it('keeps a room that refused the page unnamed when the page then fails to leave it', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        const listed = server.snapshot('a');
        const statuses: string[] = [];
        onTestFinished(page.rooms.onPresenceRestore((event) => void statuses.push(event.status)));
        server.refusePresence('a', true);
        server.dropSocket();
        seedRoomSnapshots([listed]);
        server.reopenSocket();
        await vi.waitFor(() => expect(statuses).toEqual(['failed']));
        server.refuseDeparture('a', true);

        await expect(page.rooms.leave()).rejects.toThrow();

        expect(page.rooms.current()).toBeUndefined();
    });

    it('names the other room it is in at once when the server refuses the selected one', async () => {
        const page = await openPage(server);
        await page.rooms.join('b', { scope });
        await page.rooms.join('a', { scope, leaveCurrent: false });
        const refused = Promise.withResolvers<void>();
        onTestFinished(page.rooms.onPresenceRestore((event) => event.status === 'ended' && refused.resolve()));
        const named: (string | undefined)[] = [];
        onTestFinished(page.rooms.onChange((state) => void named.push(state.currentRoomRef?.groupId)));
        const reads = server.hold('a');
        server.fail('a', 403);
        server.dropSocket();
        server.reopenSocket();
        await vi.waitFor(() => expect(server.isPresent('b')).toBe(true));
        await settle();
        reads.resolve();
        await refused.promise;

        expect(named).not.toContain(undefined);
        expect(named.at(-1)).toBe('b');
    });

    it('keeps naming the room in the next outage when its snapshot listed a later presence than the refused one', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        const statuses: string[] = [];
        onTestFinished(page.rooms.onPresenceRestore((event) => void statuses.push(event.status)));
        server.dropSocket();
        server.lagPresence('a', 403);
        server.reopenSocket();
        await vi.waitFor(() => expect(statuses).toEqual(['failed']));
        await publishRoomSnapshots([server.snapshot('a')]);
        expect(page.rooms.current()?.group.groupId).toBe('a');

        server.dropSocket();

        expect(page.rooms.current()?.group.groupId).toBe('a');
    });

    it('names the room when only the read that confirms its committed presence failed', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        const statuses: string[] = [];
        onTestFinished(page.rooms.onPresenceRestore((event) => void statuses.push(event.status)));
        server.dropSocket();
        server.lagPresence('a', 409);
        server.reopenSocket();
        await vi.waitFor(() => expect(statuses).toEqual(['failed']));

        await publishRoomSnapshots([server.snapshot('a')]);

        expect(server.isPresent('a')).toBe(true);
        expect(page.rooms.current()?.group.groupId).toBe('a');
    });

    it.each(SWITCHES.filter((change) => change.keepsMembership))(
        'names a room all the way through a $name, though the room it goes from still lists it for a while',
        async ({ run }) => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            const named: (string | undefined)[] = [];
            onTestFinished(page.rooms.onChange((state) => void named.push(state.currentRoomRef?.groupId)));
            const listed = server.snapshot('a');
            server.lagPresence('a', undefined);
            const reads = server.hold('a');

            const change = run(page);
            await vi.waitFor(() => expect(server.requestsSinceDrop().at(-1)).toBe('GET a'));
            await publishRoomSnapshots([listed, createRoomSnapshot('unrelated', ['other'])]);
            reads.resolve();
            await change;

            expect(named).not.toContain(undefined);
            expect(named.at(-1)).toBe('b');
        }
    );

    it('leaves the selected room, not another one that came back first', async () => {
        const page = await openPage(server);
        await page.rooms.join('b', { scope });
        await page.rooms.join('a', { scope, leaveCurrent: false });
        server.fail('a', 503);
        server.dropSocket();
        server.reopenSocket();
        await vi.waitFor(() => expect(server.isPresent('b')).toBe(true), 8_000);
        expect(page.rooms.selected()?.groupId).toBe('a');
        expect(page.rooms.current()?.group.groupId).toBe('a');
        server.fail('a', undefined);
        await page.rooms.leave();
        expect([server.isMember('a'), server.isMember('b')]).toEqual([false, true]);
        expect(page.rooms.selected()).toBeUndefined();
        await expectRestored(server, page, ['b']);
    });

    it('leaves the selected room when asked before the socket is back', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        server.dropSocket();
        await page.rooms.leave();
        expect(server.isMember('a')).toBe(false);
        await expectRestored(server, page, []);
    });

    describe.each(['while connected', 'before the socket is back'] as const)('%s', (when) => {
        it.each(SWITCHES)('ends the stay in the room a $name goes from', async ({ run, keepsMembership }) => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            if (when === 'before the socket is back') {
                server.dropSocket();
            }
            await run(page);
            expect(server.isMember('a')).toBe(keepsMembership);
            await expectRestored(server, page, ['b']);
        });
    });

    describe.each(['archived', 'deleted'] as const)('once its own room is %s', (status) => {
        it.each(SWITCHES.filter((change) => change.name !== 'move'))('enters another room with a $name', async ({ run }) => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            await server.end('a', status);
            await run(page);
            await expectRestored(server, page, ['b']);
        });

        it('has nothing to leave', async () => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            await server.end('a', status);
            await expect(page.rooms.leave()).resolves.toBeUndefined();
        });
    });

    describe('while it stays connected and is only told to read its access again', () => {
        it.each(['removed', 'archived', 'deleted'] as const)('names no room once it is %s', async (loss) => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            const named = recordNamedRooms(page);
            server.loseSilently('a', loss);

            await server.announceAccess('a');
            await settle();

            expect(page.rooms.current()).toBeUndefined();
            expect(named).toEqual(['a', undefined]);
        });

        it('names the other room it is in once it is removed from the selected one', async () => {
            const page = await openPage(server);
            await page.rooms.join('b', { scope });
            await page.rooms.join('a', { scope, leaveCurrent: false });
            const named = recordNamedRooms(page);
            server.loseSilently('a', 'removed');

            await server.announceAccess('a');
            await settle();

            expect(named).toEqual(['a', 'b']);
        });

        it.each([
            { name: 'workspace', noticed: { ...scope, workspaceId: 'workspace-2' } },
            { name: 'application', noticed: { ...scope, applicationId: 'app-2' } }
        ])('neither reads nor leaves its room on a notice of the same room id in another $name', async ({ noticed }) => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            await settle();
            server.loseSilently('a', 'removed');

            expect(await countReads(server, async () => await server.announceAccess('a', noticed))).toBe(0);

            expect(page.rooms.current()?.group.groupId).toBe('a');
            expect(await countReads(server, async () => await server.announceAccess('a'))).toBe(1);
        });

        it('stays in a room it entered again before the news of its removal arrived', async () => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            server.loseSilently('a', 'removed');
            server.fail('a', undefined);
            await page.rooms.join('a', { scope });
            const named = recordNamedRooms(page);

            await server.announceAccess('a');
            await settle();

            expect(new Set(named)).toEqual(new Set(['a']));
        });

        it('stays in a room it entered again while the read that found it removed was on its way', async () => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            server.loseSilently('a', 'removed');
            const answer = server.holdRefusal('a');
            await server.announceAccess('a');
            await answer.asked;
            server.fail('a', undefined);
            const joining = page.rooms.join('a', { scope });
            await settle();
            answer.release();
            await joining;
            await settle();

            expect(page.rooms.current()?.group.groupId).toBe('a');
            expect(server.isPresent('a')).toBe(true);
        });

        it.each<{ name: string; expected: string | undefined; run: (page: RallarFacade) => Promise<void>; }>([
            { name: 'leave', expected: undefined, run: async (page) => void await page.rooms.leave() },
            { name: 'switch', expected: 'b', run: async (page) => void await page.rooms.join('b', { scope }) },
            { name: 'join of the same room', expected: 'a', run: async (page) => void await page.rooms.join('a', { scope }) }
        ])('does not hold a $name behind a read of the room it is in, nor tells of its late answer', { timeout: 5_000 }, async ({ expected, run }) => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            await settle();
            const statuses: string[] = [];
            onTestFinished(page.rooms.onPresenceRestore((event) => void statuses.push(event.status)));
            const answer = server.holdRefusal('a');
            onTestFinished(answer.release);
            await server.announceAccess('a');
            await answer.asked;

            await run(page);
            const named = recordNamedRooms(page);
            answer.release();
            await settle();

            expect(statuses).toEqual([]);
            expect(new Set(named)).toEqual(new Set([expected]));
            expect(page.rooms.current()?.group.groupId).toBe(expected);
            expect(server.presentRooms()).toEqual(expected ? [expected] : []);
        });

        it('keeps naming the room while the server fails to answer, and tells no return', async () => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            const statuses: string[] = [];
            onTestFinished(page.rooms.onPresenceRestore((event) => void statuses.push(event.status)));
            const named = recordNamedRooms(page);
            server.fail('a', 503);
            await server.announceAccess('a');
            await settle();
            expect(page.rooms.current()?.group.groupId).toBe('a');

            server.fail('a', undefined);
            server.loseSilently('a', 'removed');

            await vi.waitFor(() => expect(page.rooms.current()).toBeUndefined(), 12_000);
            expect(named).toEqual(['a', undefined]);
            expect(statuses).toEqual(['ended']);
        });

        it('reads the room once for one notice and at most once more for a burst', async () => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            await settle();
            const events: string[] = [];
            onTestFinished(page.rooms.onPresenceRestore((event) => void events.push(event.status)));
            expect(await countReads(server, async () => await server.announceAccess('a'))).toBe(1);
            expect(
                await countReads(server, async () => {
                    await Promise.all(Array.from({ length: 10 }, async () => await server.announceAccess('a')));
                })
            ).toBeLessThanOrEqual(2);
            expect(await countReads(server, async () => await server.announceAccess('elsewhere'))).toBe(0);
            expect(events).toEqual([]);
        });

        it.each(SWITCHES)('names no room when the news that it lost the room comes before its $name there ended', async ({ run }) => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            onceEntering('b', async () => {
                server.loseSilently('b', 'removed');
                await server.announceAccess('b');
            });

            await run(page);
            await settle();

            expect(page.rooms.current()).toBeUndefined();
        });

        it('names no room when that news comes before it joined the same room again', async () => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            onceEntering('a', async () => {
                server.loseSilently('a', 'removed');
                await server.announceAccess('a');
            });

            await page.rooms.join('a', { scope });
            await settle();

            expect(page.rooms.current()).toBeUndefined();
        });

        it('reads the room once when the notice of its own join arrives before the join ended', async () => {
            const page = await openPage(server);
            onceEntering('a', async () => await server.announceAccess('a'));

            expect(await countReads(server, async () => void await page.rooms.join('a', { scope }))).toBe(1);

            expect(page.rooms.current()?.group.groupId).toBe('a');
        });

        it('reads the room again after an answer that neither refuses it nor promises to pass', async () => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            server.fail('a', 400);
            await server.announceAccess('a');
            await settle();
            expect(page.rooms.current()?.group.groupId).toBe('a');

            server.loseSilently('a', 'removed');

            await vi.waitFor(() => expect(page.rooms.current()).toBeUndefined(), 4_000);
        });

        it('does not put the player back in a room whose leave ended only its presence', async () => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            server.refuseDeparture('a', true);
            await expect(page.rooms.leave()).rejects.toThrow();
            await publishRoomSnapshots([server.snapshot('a')]);
            expect(page.rooms.current()).toBeUndefined();

            await server.announceAccess('a');
            await settle();

            expect([server.isMember('a'), server.isPresent('a')]).toEqual([true, false]);
            expect(page.rooms.current()).toBeUndefined();
        });

        it('tells nothing of a failing check once its return was refused', async () => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            const statuses: string[] = [];
            onTestFinished(page.rooms.onPresenceRestore((event) => void statuses.push(event.status)));
            server.refusePresence('a', true);
            server.dropSocket();
            server.reopenSocket();
            await vi.waitFor(() => expect(statuses).toEqual(['failed']));

            server.garble('a');
            await server.announceAccess('a');
            await settle();

            expect(statuses).toEqual(['failed']);
        });

        it('reads every room it is in when notices may have been lost', async () => {
            const page = await openPage(server);
            await page.rooms.join('b', { scope });
            await page.rooms.join('a', { scope, leaveCurrent: false });
            server.loseSilently('a', 'archived');

            expect(await countReads(server, async () => await server.announceLostNotices())).toBe(2);

            expect(page.rooms.current()?.group.groupId).toBe('b');
        });
    });

    describe('when the server answers that its room ended', () => {
        const readings: readonly Readonly<{ name: string; read: (server: RoomServer) => Promise<void>; }>[] = [
            {
                name: 'an access notice',
                read: async (server) => {
                    server.loseSilently('a', 'archived');
                    await server.announceAccess('a');
                }
            },
            {
                name: 'a new socket',
                read: async (server) => {
                    server.dropSocket();
                    server.loseSilently('a', 'archived');
                    server.reopenSocket();
                }
            },
            {
                name: 'a return whose answer was lost',
                read: async (server) => {
                    server.dropSocket();
                    losePresenceAnswers('a', () => server.loseSilently('a', 'archived'));
                    server.reopenSocket();
                }
            }
        ];

        it.each(readings)('no longer lists the archived room after $name, and tells its end once', async ({ read }) => {
            const page = await openPage(server);
            await page.rooms.join('b', { scope });
            await page.rooms.join('a', { scope, leaveCurrent: false });
            const statuses = recordRestoresOf(page, 'a');
            const listedOnceEnded: (readonly string[])[] = [];
            onTestFinished(page.rooms.onPresenceRestore((event) => {
                if (event.status === 'ended') {
                    listedOnceEnded.push(listRooms(page));
                }
            }));
            expect(listRooms(page)).toEqual(['a', 'b']);

            await read(server);
            await vi.waitFor(() => expect(statuses).toEqual(['ended']), 8_000);
            await settle();

            expect(listedOnceEnded).toEqual([['b']]);
            expect(listRooms(page)).toEqual(['b']);
            expect(page.rooms.current()?.group.groupId).toBe('b');
            expect(statuses).toEqual(['ended']);
        });

        it('lists a room it may still read as one it is not in once it was removed there', async () => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            expect(page.rooms.state().rooms).toMatchObject([{ roomId: 'a', isJoined: true }]);
            server.removeFromReadableRoom('a');

            await server.announceAccess('a');
            await settle();

            expect(page.rooms.state().rooms).toMatchObject([{ roomId: 'a', isJoined: false }]);
        });

        it('is out of the room, told once, though its cache could not take the answer', async () => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            const statuses = recordRestoresOf(page, 'a');
            const listed = server.snapshot('a');
            const presenceRevision = listed.causalRevision.presenceRevision + 1;
            server.loseSilently('a', 'archived');
            // Neither snapshot is the later one: this has the later presence, the server's the later room.
            seedRoomSnapshots([{
                ...listed,
                causalRevision: { ...listed.causalRevision, presenceRevision },
                group: { ...listed.group, presenceVersion: presenceRevision }
            }]);

            await server.announceAccess('a');
            await settle();

            expect(listRooms(page)).toEqual(['a']);
            expect(page.rooms.current()).toBeUndefined();
            expect(statuses).toEqual(['ended']);
        });
    });

    it('does not put another room in the place of the one it leaves after an outage ended its connection', async () => {
        const page = await openPage(server);
        await page.rooms.join('b', { scope });
        await page.rooms.join('a', { scope, leaveCurrent: false });
        server.dropSocket();
        await runtime.serverClocks.at(-1)?.close(new Error('Remote clock observation has expired.'));
        server.fail('a', 503);
        await page.connect();
        server.reopenSocket();
        await vi.waitFor(() => expect(server.isPresent('b')).toBe(true), 8_000);
        server.fail('a', undefined);
        await page.rooms.leave();
        expect(page.rooms.current()).toBeUndefined();
        await page.rooms.join('c', { scope });
        expect([server.isMember('a'), server.isMember('b'), server.isMember('c')]).toEqual([false, true, true]);
    });

    it('returns to its rooms on the next connect after it gave up reconnecting', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        server.dropSocket();
        server.giveUpReconnecting();
        await page.connect();
        server.reopenSocket();
        await vi.waitFor(() => expect(server.isPresent('a')).toBe(true), 8_000);
    });

    it('connects for the first room call of a page that never connected', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const page = createRallarFacade();
        onTestFinished(async () => await page.disconnect());
        page.setDefaults(scope);
        await defaultRepositoryManager.delete(groupStateSnapshotRepositoryToken);
        const joining = page.rooms.join('a', { scope });
        configureGroupStateSnapshotRepository({ ttlMs: 60_000 });
        await joining;
        expect(server.isPresent('a')).toBe(true);
    });

    it('waits for the restore of the room it joins again', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        await page.rooms.join('b', { scope, leaveCurrent: false });
        const slow = server.hold('a');
        server.dropSocket();
        server.reopenSocket();
        await vi.waitFor(() => expect(server.requestsSinceDrop()).toContain('GET a'));
        const joining = page.rooms.join('a', { scope, leaveCurrent: false });
        await settle();
        expect(server.requestsSinceDrop()).not.toContain('POST a');
        slow.resolve();
        await joining;
        expect(server.requestsSinceDrop().filter((request) => request.endsWith(' a'))).toEqual(['GET a', 'PUT a', 'POST a', 'PUT a']);
    });

    it.each([['a', 'the room it names'], ['b', 'the selected room when it names none']] as const)(
        'waits with a leave for the restore of %s, %s',
        async (room, _which) => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            await page.rooms.join('b', { scope, leaveCurrent: false });
            const slow = server.hold(room);
            server.dropSocket();
            server.reopenSocket();
            await vi.waitFor(() => expect(server.requestsSinceDrop()).toContain(`GET ${room}`));
            const leaving = page.rooms.leave(room === 'a' ? 'a' : undefined);
            await settle();
            expect(server.isMember(room)).toBe(true);
            slow.resolve();
            await leaving;
            expect(server.isMember(room)).toBe(false);
        }
    );

    it('stays out of its rooms after the page was hidden', async () => {
        const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
        vi.stubGlobal('document', document);
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        document.visibilityState = 'hidden';
        document.dispatchEvent(new Event('visibilitychange'));
        await expectRestored(server, page, []);
    });

    it('does not return to a room that no longer lists the member, even when it is added there again', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        await page.rooms.join('b', { scope, leaveCurrent: false });
        await publishRoomSnapshots([createRoomSnapshot('a', ['other'], scope), server.snapshot('b')]);
        await settle();
        await expectRestored(server, page, ['b']);
    });

    it.each([
        ['another page takes its session', async (_page: RallarFacade, room: RoomServer) => await room.replaceSocket()],
        ['the application disconnects after an outage ended its connection', async (page: RallarFacade) => {
            await runtime.serverClocks.at(-1)?.close(new Error('Remote clock observation has expired.'));
            await page.disconnect();
        }],
        ['its selected room is archived', async (_page: RallarFacade, room: RoomServer) => await room.end('a', 'archived')],
        ['its return to its selected room is refused', async (page: RallarFacade, room: RoomServer) => {
            const ended: string[] = [];
            onTestFinished(page.rooms.onPresenceRestore((event) => {
                if (event.status === 'ended') {
                    ended.push(event.roomRef.groupId);
                }
            }));
            room.dropSocket();
            room.fail('a', 404);
            room.reopenSocket();
            await vi.waitFor(() => expect(ended).toEqual(['a']), 8_000);
        }],
        [
            'it is removed from its selected room',
            async (_page: RallarFacade, room: RoomServer) => await publishRoomSnapshots([createRoomSnapshot('a', ['other'], scope), room.snapshot('b')])
        ]
    ])('tells the application which room is current once %s', async (_name, end) => {
        const page = await openPage(server);
        await page.rooms.join('b', { scope });
        await page.rooms.join('a', { scope, leaveCurrent: false });
        const told: (string | undefined)[] = [];
        onTestFinished(page.rooms.onChange((state) => {
            told.push(state.currentRoomId);
        }));
        await end(page, server);
        await settle();
        expect(told.at(-1)).toBe('b');
        expect(page.rooms.current()?.group.groupId).toBe('b');
    });

    describe('a room wait of a page whose snapshot of the room is gone during an outage', () => {
        const WAIT_MS = 1_500;

        async function waitThroughOutage(): Promise<Readonly<{ readiness: Promise<string | undefined>; waitedMs: () => number; }>> {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            const startedAtMs = performance.now();
            const readiness = page.rtc.waitForRoom({ ...scope, groupId: 'a' }, { minReadyPeers: 1, connect: false, timeoutMs: WAIT_MS })
                .then((status) => status.rtc.reason);
            await settle();
            server.dropSocket();
            const observed = findGroupStateSnapshotByRef({ ...scope, groupId: 'a' });
            if (!observed) {
                throw new Error('The page holds no snapshot of its room.');
            }
            await removeMissingRoomSnapshot(observed.group, observed);
            await notifyCacheListeners([observed]);
            await settle();
            return { readiness, waitedMs: () => performance.now() - startedAtMs };
        }

        it('lasts its own time when the page returns to the room', async () => {
            const wait = await waitThroughOutage();
            server.reopenSocket();

            await expect(wait.readiness).resolves.toBe('Room RTC wait ended with timeout.');
            expect(wait.waitedMs()).toBeGreaterThanOrEqual(WAIT_MS - 10);
            expect(server.presentRooms()).toEqual(['a']);
        });

        it('ends once the server answers that the room is gone', async () => {
            const wait = await waitThroughOutage();
            server.fail('a', 404);
            server.reopenSocket();

            await expect(wait.readiness).resolves.toBe('Room has no RTC peer targets.');
            expect(wait.waitedMs()).toBeLessThan(WAIT_MS);
        });
    });

    describe('after more than 60 s without news of its room', () => {
        // The runtime's own session would expire in the meantime.
        beforeEach(() => {
            const lasting = { ...runtime.session, expiresAtEpochMs: Date.now() + 3_600_000 };
            runtime.readSession.mockReturnValue(lasting);
            onTestFinished(() => void Object.assign(runtime.context, { session: runtime.session }));
            Object.assign(runtime.context, { session: lasting });
        });

        /** The room's snapshot expired, and then the page hears of something else, such as another person. */
        async function hearNothingOfTheRoom(): Promise<void> {
            onTestFinished(() => void vi.useRealTimers());
            vi.setSystemTime(Date.now() + BROWSER_STATE_CACHE_TTL_MS + 1);
            expect(findGroupStateSnapshotByRef({ ...scope, groupId: 'a' })).toBeUndefined();
            await notifyCacheListeners([]);
        }

        /** The next connection of the page begins with an empty cache. */
        async function openNextConnection(page: RallarFacade): Promise<void> {
            await runtime.serverClocks.at(-1)?.close(new Error('Remote clock observation has expired.'));
            configureGroupStateSnapshotRepository({ ttlMs: BROWSER_STATE_CACHE_TTL_MS });
            await page.connect();
            await notifyCacheListeners([]);
        }

        it.each([
            { name: 'its own connection', reconnect: async () => {} },
            { name: 'a new connection', reconnect: openNextConnection }
        ])('shows the room without a break until it is back over $name', async ({ reconnect }) => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            const shown = recordShownRooms(page);
            server.dropSocket();
            await hearNothingOfTheRoom();
            expect(page.rooms.state().shownRoom?.group.groupId).toBe('a');

            await reconnect(page);
            server.reopenSocket();
            await vi.waitFor(() => expect(server.isPresent('a')).toBe(true), 8_000);
            await settle();

            expect(new Set(shown)).toEqual(new Set(['a']));
        });

        describe.each([
            { cache: 'the expired snapshot', reconnect: async () => {} },
            {
                cache: 'the empty cache of a new connection',
                reconnect: async (page: RallarFacade) => {
                    // The next connection reads its rooms at once, and would so fill its cache.
                    server.fail('a', 503);
                    await openNextConnection(page);
                    await settle();
                    server.fail('a', undefined);
                }
            }
        ])('with $cache', ({ reconnect }) => {
            it.each<Readonly<{ answer: string; prepare: () => void; isRefused: boolean; }>>([
                { answer: 'is accepted', prepare: () => {}, isRefused: false },
                { answer: 'finds no room', prepare: () => server.fail('a', 404), isRefused: true },
                { answer: 'loses its answer', prepare: () => server.loseDisconnectAnswers(), isRefused: true }
            ])('shows no room, for good, after a leave that $answer', async ({ prepare, isRefused }) => {
                const page = await openPage(server);
                await page.rooms.join('a', { scope });
                await hearNothingOfTheRoom();
                await reconnect(page);
                const shown = recordShownRooms(page);
                expect(shown).toEqual(['a']);
                prepare();

                const leaving = page.rooms.leave({ timeoutMs: 1_000 });
                await (isRefused ? expect(leaving).rejects.toThrow() : leaving);

                expect(page.rooms.state().shownRoom).toBeUndefined();
                expect(shown.at(-1)).toBeUndefined();
                await notifyCacheListeners([]);
                expect(page.rooms.state().shownRoom).toBeUndefined();
            });

            it('refuses what names no room, and reads no snapshot or director of the shown one', async () => {
                const page = await openPage(server);
                await page.rooms.join('a', { scope });
                await hearNothingOfTheRoom();
                await reconnect(page);
                const room = { ...scope, groupId: 'a' };
                expect(page.rooms.state().shownRoom?.group.groupId).toBe('a');
                expect(page.rooms.current()).toBeUndefined();
                expect(listRooms(page)).toEqual([]);

                await expect(page.director.appoint()).rejects.toThrow('Cannot appoint director: no room selected.');
                await expect(page.director.resign()).rejects.toThrow('Cannot resign director: no room selected.');
                await expect(page.messages.ws.send({ topicId: 'room.feed', typeId: 'note', payload: {} })).rejects.toThrow();
                expect(() => page.rooms.session()).toThrow('Cannot create room session: no scoped room reference.');
                expect(page.rooms.session(room).snapshot()).toBeUndefined();
                expect(page.director.status().role).toBe('none');
            });
        });

        it('has no peer to send to there, and no role on its topics', async () => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            const room = { ...scope, groupId: 'a' };
            await holdRelayLayout(room);
            const joined = createRoomSnapshot('a', ['session-1', 'peer-a', 'peer-c'], scope);
            const topics = { 'room.feed': { publish: true, subscribe: true } };
            const grant = { ...room, principalId: runtime.session.clientId, topics, updated: joined.group.updated };
            const acceptedLayoutIdentity = { groupRevision: 1, presenceRevision: 3, version: 1, state: 'active' as const };
            const group = { ...joined.group, acceptedLayoutIdentity };
            await publishRoomSnapshots([{ ...joined, group, publicationGrants: [grant] }]);
            const readRights = () => [page.rtc.roomStatus(room).rtc.desiredPeerIds, page.rooms.session(room).topicRole('room.feed')];
            expect(readRights()).toEqual([['peer-a', 'peer-c'], 'publisher-subscriber']);

            await hearNothingOfTheRoom();

            expect(page.rooms.state().shownRoom?.group.groupId).toBe('a');
            expect(readRights()).toEqual([[], 'none']);
        });

        it('shows no room once the server answers that the player was removed meanwhile', async () => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            const statuses = recordRestoresOf(page, 'a');
            server.dropSocket();
            await hearNothingOfTheRoom();
            server.loseSilently('a', 'removed');
            expect(page.rooms.state().shownRoom?.group.groupId).toBe('a');

            server.reopenSocket();
            await vi.waitFor(() => expect(statuses).toEqual(['ended']), 8_000);

            expect(page.rooms.state().shownRoom).toBeUndefined();
            expect(listRooms(page)).toEqual([]);
        });

        it('shows no room once a refresh finds none', async () => {
            const page = await openPage(server);
            await page.rooms.join('a', { scope });
            await hearNothingOfTheRoom();
            server.fail('a', 404);

            await expect(page.rooms.session({ ...scope, groupId: 'a' }).refresh()).rejects.toThrow();

            expect(page.rooms.state().shownRoom).toBeUndefined();
        });
    });

    describe('while its stored session cannot be read', () => {
        let document: EventTarget & { visibilityState: string; };
        let page: RallarFacade;

        function readBlockedSession(): never {
            throw new DOMException('The storage is blocked.', 'SecurityError');
        }

        beforeEach(async () => {
            document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
            vi.stubGlobal('document', document);
            vi.spyOn(console, 'error').mockImplementation(() => {});
            page = await openPage(server);
            await page.rooms.join('a', { scope });
            runtime.readSession.mockImplementation(readBlockedSession);
        });

        it('disconnects when asked', async () => {
            await page.disconnect().catch(() => {});
            expect(page.isConnected()).toBe(false);
        });

        it('disconnects when asked while it waits for the lane of a room', async () => {
            runtime.readSession.mockImplementation(() => runtime.session);
            const abort = new AbortController();
            void page.rtc.waitForRoom({ ...scope, groupId: 'a' }, { minReadyPeers: 1, connect: false, signal: abort.signal });
            await settle();
            runtime.readSession.mockImplementation(readBlockedSession);

            await Promise.resolve().then(() => page.disconnect()).catch(() => {});

            expect(page.isConnected()).toBe(false);
            runtime.readSession.mockImplementation(() => runtime.session);
            abort.abort();
        });

        it('ends a wait for the lane of a room at its limit', async () => {
            runtime.readSession.mockImplementation(() => runtime.session);
            const waiting = page.rtc.waitForRoom({ ...scope, groupId: 'a' }, { minReadyPeers: 1, connect: false, timeoutMs: 300 });
            await settle();
            runtime.readSession.mockImplementation(readBlockedSession);

            expect((await waiting).rtc.reason).toBe('Room has no RTC peer targets.');
        });

        it('tells the app that it is out of its room once it is hidden', async () => {
            runtime.readSession.mockImplementation(() => runtime.session);
            const named: (string | undefined)[] = [];
            onTestFinished(page.rooms.onChange((state) => void named.push(state.currentRoomRef?.groupId)));
            runtime.readSession.mockImplementation(readBlockedSession);

            document.visibilityState = 'hidden';
            document.dispatchEvent(new Event('visibilitychange'));

            expect(named).toEqual(['a', undefined]);
        });

        it('is out of its rooms once it is hidden', async () => {
            document.visibilityState = 'hidden';
            document.dispatchEvent(new Event('visibilitychange'));
            runtime.readSession.mockReturnValue(runtime.session);
            await expectRestored(server, page, []);
        });
    });

    it('does not read a session when it is hidden without having entered a room', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const document = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
        vi.stubGlobal('document', document);
        const page = createRallarFacade();
        onTestFinished(async () => await page.disconnect());
        const reads: string[] = [];
        runtime.readSession.mockImplementation(() => {
            reads.push('session');
            return runtime.session;
        });
        document.dispatchEvent(new Event('visibilitychange'));
        expect(reads).toEqual([]);
    });

    it('rejects, and does not throw, for a room target that is missing', async () => {
        const page = await openPage(server);
        const missing: { room?: string; } = {};
        // @ts-expect-error An untyped application can pass no room.
        const joining = page.rooms.join(missing.room);
        await expect(joining).rejects.toThrow();
    });
});

async function openPage(server: RoomServer): Promise<RallarFacade> {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    const page = createRallarFacade();
    page.setDefaults(scope);
    vi.spyOn(runtime.context.middleware.webSocketQueueBox.socket, 'onWebsocketCallbacksDo').mockImplementation((id, callbacks) => {
        server.callbacks.set(id, callbacks);
        return runtime.context.middleware.webSocketQueueBox.socket;
    });
    vi.spyOn(runtime.context.middleware.ownWsConnectionGeneration, 'read').mockImplementation(async () => Either.ofRight(server.connectionGenerationId));
    vi.spyOn(runtime.context.middleware.ownWsConnectionGeneration, 'readKnown').mockImplementation(() => server.connectionGenerationId);
    onTestFinished(async () => await page.disconnect());
    await page.connect();
    server.reopenSocket();
    return page;
}

/** Runs once the server has let the page into the room, before the page has its answer. */
function onceEntering(room: string, act: () => Promise<void>): void {
    const answer = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
        const answered = await answer(url, init);
        if (init?.method === 'PUT' && String(url).includes(`/groups/${room}/`)) {
            vi.stubGlobal('fetch', answer);
            await act();
        }
        return answered;
    });
}

/** What the page names from now on, first the room it names already. */
function recordNamedRooms(page: RallarFacade): readonly (string | undefined)[] {
    const named: (string | undefined)[] = [];
    onTestFinished(page.rooms.onChange((state) => void named.push(state.currentRoomRef?.groupId)));
    return named;
}

/** What the page shows from now on, first the room it shows already. */
function recordShownRooms(page: RallarFacade): readonly (string | undefined)[] {
    const shown: (string | undefined)[] = [];
    onTestFinished(page.rooms.onChange((state) => void shown.push(state.shownRoom?.group.groupId)));
    return shown;
}

function listRooms(page: RallarFacade): readonly string[] {
    return page.rooms.state().rooms.map((room) => room.roomId).toSorted();
}

/** What the page is told of its returns to the room from now on. */
function recordRestoresOf(page: RallarFacade, room: string): readonly string[] {
    const statuses: string[] = [];
    onTestFinished(page.rooms.onPresenceRestore((event) => {
        if (event.roomRef.groupId === room) {
            statuses.push(event.status);
        }
    }));
    return statuses;
}

async function expectRestored(server: RoomServer, page: RallarFacade, rooms: readonly string[]): Promise<void> {
    const restored: string[] = [];
    const stop = page.rooms.onPresenceRestore((event) => {
        if (event.status === 'restored') {
            restored.push(event.roomRef.groupId);
        }
    });
    server.dropSocket();
    server.reopenSocket();
    await vi.waitFor(() => expect(restored.length).toBeGreaterThanOrEqual(rooms.length), 8_000);
    await settle();
    stop();
    expect([...restored].sort()).toEqual([...rooms].sort());
    expect(server.presentRooms()).toEqual([...rooms].sort());
}

function createRoomEntry(page: RallarFacade): RallarRoomEntry {
    const saved = new Map<string, string>();
    return new RallarRoomEntry({
        auth: { session: () => page.session(), onChange: (listener, options) => page.auth.onChange(listener, options) },
        rooms: page.rooms,
        storage: {
            getItem: (key) => saved.get(key) ?? null,
            setItem: (key, value) => void saved.set(key, value),
            removeItem: (key) => void saved.delete(key)
        },
        location: { read: () => 'https://game.test/', replace: () => {}, onChange: () => () => {} }
    }, { scope });
}

/** The server commits no presence in the room from now on, and the page hears no answer to its requests for one. */
function losePresenceAnswers(room: string, meanwhile: () => void): void {
    const answer = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'PUT' && String(url).includes(`/groups/${room}/`)) {
            meanwhile();
            throw new TypeError('Failed to fetch');
        }
        return await answer(url, init);
    });
}

async function countReads(server: RoomServer, act: () => Promise<void>): Promise<number> {
    const before = server.requestsSinceDrop().length;
    await act();
    await settle();
    return server.requestsSinceDrop().slice(before).filter((request) => request.startsWith('GET')).length;
}

async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 50));
}

interface ServedRoom {
    readonly snapshot: GroupSnapshot;
    readonly member: boolean;
}

/** Holds each room's membership and this session's presence, as the API answers them. */
class RoomServer {
    readonly callbacks = new Map<string, WebSocketClientCallbacks>();
    connectionGenerationId = 'socket-1';
    private sockets = 1;
    private readonly rooms = new Map<string, ServedRoom>();
    private readonly failures = new Map<string, number>();
    private readonly refusingPresence = new Set<string>();
    private readonly garbled = new Set<string>();
    private keeping: string | undefined;
    private losingDisconnectAnswers = false;
    private readonly lagging = new Map<string, number | undefined>();
    private readonly held = new Map<string, Promise<void>>();
    private requests: string[] = [];
    private refusal: Readonly<{ room: string; asked: () => void; released: Promise<void>; }> | undefined;

    /** The room's reads answer once the returned promise resolves. */
    hold(room: string): PromiseWithResolvers<void> {
        const held = Promise.withResolvers<void>();
        this.held.set(room, held.promise);
        return held;
    }

    /** The room's next read is refused, but its answer waits. */
    holdRefusal(room: string): Readonly<{ asked: Promise<void>; release: () => void; }> {
        const asked = Promise.withResolvers<void>();
        const released = Promise.withResolvers<void>();
        this.refusal = { room, asked: asked.resolve, released: released.promise };
        return { asked: asked.promise, release: released.resolve };
    }

    snapshot(id: string): GroupSnapshot {
        const room = this.rooms.get(id);
        if (!room) {
            throw new Error(`The server has no room ${id}.`);
        }
        return room.snapshot;
    }

    /** The room still lists the member and shows it; only this session's presence is refused, as at a session limit. */
    refusePresence(room: string, refuse: boolean): void {
        if (refuse) {
            this.refusingPresence.add(room);
        }
        else {
            this.refusingPresence.delete(room);
        }
    }

    loseDisconnectAnswers(): void {
        this.losingDisconnectAnswers = true;
    }

    /** The room lets the session's presence go but keeps the member, as with its last owner. */
    refuseDeparture(room: string, refuse: boolean): void {
        this.keeping = refuse ? room : undefined;
    }

    /** A write's answer still shows the presence from before it; reads after it fail with the status, if one is given. */
    lagPresence(room: string, status: number | undefined): void {
        this.lagging.set(room, status);
    }

    /** The room's reads answer with a body the page cannot read. */
    garble(room: string): void {
        this.garbled.add(room);
    }

    fail(room: string, status: number | undefined): void {
        if (status === undefined) {
            this.failures.delete(room);
        }
        else {
            this.failures.set(room, status);
        }
    }

    /** The room's only owner ends it: nobody is present there, and an owner cannot leave without a successor. */
    async end(id: string, status: 'archived' | 'deleted'): Promise<void> {
        const snapshot = withPresence(this.snapshot(id), undefined);
        const { status: _active, archived: _archived, deleted: _deleted, ...group } = snapshot.group;
        const stamp = group.created;
        const ended: GroupSnapshot = {
            ...snapshot,
            group: status === 'archived'
                ? { ...group, status, archived: stamp, deleted: null }
                : { ...group, status, archived: null, deleted: stamp }
        };
        this.rooms.set(id, { member: true, snapshot: ended });
        this.failures.set(id, 403);
        await publishRoomSnapshots([...this.rooms.values()].map((room) => room.snapshot));
        await settle();
    }

    /** The room changes and no member is sent its snapshot; the page still lists itself there. */
    loseSilently(id: string, loss: 'removed' | 'archived' | 'deleted'): void {
        const snapshot = this.snapshot(id);
        if (loss !== 'archived') {
            this.rooms.set(id, { member: false, snapshot: withPresence(snapshot, undefined) });
            this.failures.set(id, 403);
            return;
        }
        this.rooms.set(id, { member: true, snapshot: toArchivedRoomSnapshot(snapshot) });
    }

    /** The player is removed, silently, from a room that everyone may read. */
    removeFromReadableRoom(id: string): void {
        const snapshot = withPresence(toNextRoomRevision(this.snapshot(id)), undefined);
        const members = snapshot.members.filter((member) => member.principalId !== runtime.session.clientId);
        const group = { ...snapshot.group, activeMemberCount: members.length };
        this.rooms.set(id, { member: false, snapshot: { ...snapshot, group, members, memberCount: members.length } });
    }

    /** Tells the player, over the socket, to read their access to the room again. */
    async announceAccess(groupId: string, noticed: StateScope = scope): Promise<void> {
        const principalId = runtime.session.clientId;
        await this.deliver(AppTopics.viewInvalidated, {
            version: 1,
            resource: 'room-access',
            scope: { ...noticed },
            groupId,
            principalId,
            changeId: crypto.randomUUID()
        }, {
            mode: 'broadcast',
            scope: 'principal',
            principalRef: { ...noticed, principalId }
        });
    }

    /** Tells every page that notices may have been lost. */
    async announceLostNotices(): Promise<void> {
        await this.deliver(AppTopics.viewResync, { version: 1 }, { mode: 'broadcast', scope: 'world' });
    }

    private async deliver(topic: string, resource: ApiJsonObject, targets: NonNullable<ALMessage['targets']>): Promise<void> {
        const message = newALUntargetedMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'server',
            route: newALRoute(topic, 'server', crypto.randomUUID()),
            typeId: topic,
            resource
        });
        const targeted = { ...message, targets };
        const inbox = vi.mocked(runtime.context.middleware.webSocketQueueBox.onAnyInboxMessageDo).mock.calls.at(-1)![1];
        await inbox.onMessage(targeted, toResourceEntry(topic, targeted));
    }

    dropSocket(): void {
        this.requests = [];
        for (const [id, room] of this.rooms) {
            this.rooms.set(id, { ...room, snapshot: withPresence(room.snapshot, undefined) });
        }
        // The room's other members hear the departure, so the page's cached rooms no longer list it either.
        seedRoomSnapshots([...this.rooms.values()].map((room) => room.snapshot));
        this.connectionGenerationId = `socket-${++this.sockets}`;
        this.callbacks.forEach((callbacks) => callbacks.onClose?.(new CloseEvent('close', { code: 1006 })));
    }

    /** A later page of the session takes the socket; the page's cached rooms still list the session. */
    async replaceSocket(): Promise<void> {
        const replaced = new CloseEvent('close', CONNECTION_REPLACED_CLOSE);
        this.callbacks.forEach((callbacks) => callbacks.onClose?.(replaced));
        await settle();
    }

    giveUpReconnecting(): void {
        this.callbacks.forEach((callbacks) => callbacks.onReconnectExhausted?.());
    }

    reopenSocket(): void {
        this.callbacks.forEach((callbacks) => callbacks.onOpen?.(new Event('open')));
    }

    requestsSinceDrop(): readonly string[] {
        return this.requests;
    }

    isMember(id: string): boolean {
        return this.rooms.get(id)?.member ?? false;
    }

    isPresent(id: string): boolean {
        return this.rooms.get(id)?.snapshot.activeSessions.some((row) => row.sessionId === 'session-1') ?? false;
    }

    presentRooms(): readonly string[] {
        return [...this.rooms.keys()].filter((id) => this.isPresent(id)).sort();
    }

    async answer(url: string, init?: RequestInit): Promise<Response> {
        const id = toRequestedRoom(url, init);
        const method = init?.method ?? 'GET';
        this.requests.push(`${method} ${id}`);
        if (method === 'GET') {
            await this.held.get(id);
        }
        const refusal = this.refusal;
        if (method === 'GET' && refusal?.room === id) {
            this.refusal = undefined;
            refusal.asked();
            await refusal.released;
            return new Response('failed', { status: 403 });
        }
        if (this.keeping === id && url.includes('/members/')) {
            return new Response('failed', { status: 403 });
        }
        if (method === 'GET' && this.garbled.has(id)) {
            return new Response('{}');
        }
        const failure = method === 'PUT' && this.refusingPresence.has(id) ? 403 : this.failures.get(id);
        if (failure !== undefined) {
            return new Response('failed', { status: failure });
        }
        const room = this.rooms.get(id) ?? { snapshot: withPresence(createRoomSnapshot(id, ['other', 'session-1']), undefined), member: false };
        const next = answerRoom(room, url, method, init);
        this.rooms.set(id, next);
        if (this.losingDisconnectAnswers && url.includes('/disconnect/')) {
            throw new TypeError('Failed to fetch');
        }
        if (method !== 'GET' && this.lagging.has(id)) {
            this.fail(id, this.lagging.get(id));
            return toResponse(room.snapshot, room.snapshot);
        }
        return toResponse(next.snapshot, url.includes('/quick-join/') ? { status: 'joined', snapshot: next.snapshot } : next.snapshot);
    }
}

/** A create names its room in the body; a quick join is always given room b. */
function toRequestedRoom(url: string, init: RequestInit | undefined): string {
    const named = /\/groups\/([^/?]+)/.exec(url)?.[1];
    if (named === 'quick-join') {
        return 'b';
    }
    return named ?? String(requireRecord(JSON.parse(String(init?.body)), 'Create').groupId);
}

function answerRoom(room: ServedRoom, url: string, method: string, init: RequestInit | undefined): ServedRoom {
    if (method === 'GET') {
        return room;
    }
    if (url.includes('/members/')) {
        return { member: false, snapshot: withPresence(room.snapshot, undefined) };
    }
    if (method === 'PUT') {
        return { member: true, snapshot: withPresence(room.snapshot, toPresence(init)) };
    }
    if (url.includes('/disconnect/')) {
        return { ...room, snapshot: withPresence(room.snapshot, undefined) };
    }
    return { ...room, member: true };
}

type PresenceEntry = Pick<GroupPresenceSession, 'generationId' | 'connectionGenerationId' | 'expiresAtEpochMs'>;

function toPresence(init: RequestInit | undefined): PresenceEntry {
    const body = requireRecord(JSON.parse(String(init?.body)), 'Presence');
    return {
        generationId: String(body.generationId),
        connectionGenerationId: String(body.connectionGenerationId),
        expiresAtEpochMs: Number(body.expiresAtEpochMs)
    };
}

function toNextRoomRevision(snapshot: GroupSnapshot): GroupSnapshot {
    const groupRevision = snapshot.causalRevision.groupRevision + 1;
    return {
        ...snapshot,
        causalRevision: { ...snapshot.causalRevision, groupRevision },
        group: { ...snapshot.group, snapshotVersion: groupRevision }
    };
}

function withPresence(snapshot: GroupSnapshot, presence: PresenceEntry | undefined): GroupSnapshot {
    const others = snapshot.activeSessions.filter((row) => row.sessionId !== 'session-1');
    const [template] = createRoomSnapshot(snapshot.group.groupId, ['session-1']).activeSessions;
    const presenceRevision = snapshot.causalRevision.presenceRevision + 1;
    return {
        ...snapshot,
        causalRevision: { ...snapshot.causalRevision, presenceRevision },
        group: { ...snapshot.group, presenceVersion: presenceRevision },
        onlineMemberCount: others.length + (presence ? 1 : 0),
        activeSessions: presence
            ? [...others, {
                ...template,
                ...presence
            }]
            : others
    };
}

function toResponse(snapshot: GroupSnapshot, body: object): Response {
    return Response.json(body, {
        headers: {
            'cache-control': 'no-store',
            'rallar-state-source': 'durable',
            'rallar-group-revision': String(snapshot.causalRevision.groupRevision),
            'rallar-presence-revision': String(snapshot.causalRevision.presenceRevision)
        }
    });
}
