import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

// First: its auth mock must be in place before a shared-web module binds the page's tab session (D1135).
import {
    createRoomSnapshot,
    getRoomWorkflowMocks,
    publishRoomSnapshots,
    resetRoomWorkflowTestRuntime,
    seedRoomSnapshots
} from './room-workflow-test-runtime.ts';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import type { RallarFacade } from '@shared-web/browser/rallar-facade-contract.ts';
import { isRoomLeftByLastOwner } from '@shared-web/browser/rooms/entry/is-room-left-by-last-owner.ts';
import { requireRecord } from '@shared/api/exact-object-decoding.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';

const runtime = getRoomWorkflowMocks();
const scope = { applicationId: 'app-1', workspaceId: 'workspace-1' };
const OTHER_TAB = 'session-of-the-other-tab';

installFakeBroadcastChannelPerTest();

describe('leaving a room whose server keeps the player as its last owner', () => {
    let server: OwnedRoomServer;

    beforeEach(async () => {
        resetRoomWorkflowTestRuntime();
        configureApiClient({ apiBaseUrl: '' });
        const actual = await vi.importActual<typeof import('@shared-web/browser/rooms/room-group-state-workflows.ts')>(
            '@shared-web/browser/rooms/room-group-state-workflows.ts'
        );
        runtime.createAndJoinStateGroup.mockImplementation(actual.createAndJoinStateGroup);
        runtime.joinStateGroup.mockImplementation(actual.joinStateGroup);
        runtime.leaveStateGroup.mockImplementation(actual.leaveStateGroup);
        server = new OwnedRoomServer();
        vi.stubGlobal('fetch', async (url: RequestInfo | URL, init?: RequestInit) => await server.answer(String(url), init));
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('tells the app at once that it is in no room, and still rejects with the refusal', async () => {
        const page = await openPageIn('owned');
        const listed = page.rooms.current();
        const named = recordNamedRooms(page);

        await expect(page.rooms.leave()).rejects.toMatchObject({ status: 403 });

        expect(named).toEqual(['owned', undefined]);
        expect(page.rooms.current()).toBeUndefined();
        expect(page.rooms.selected()).toBeUndefined();
        expect(page.rooms.list().map((room) => room.snapshot)).toEqual([listed]);
    });

    it('tells it also when a page that never selected the room leaves it', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        seedRoomSnapshots([server.snapshot('owned', ['session-1'])]);
        const page = createRallarFacade();
        const named = recordNamedRooms(page);

        await expect(page.rooms.leave()).rejects.toMatchObject({ status: 403 });

        expect(named.at(0)).toBe('owned');
        expect(named.at(-1)).toBeUndefined();
    });

    it('has left the room once the refused leave ended its presence', async () => {
        const page = await openPageIn('owned');

        const failure = await readLeaveFailure(page);

        expect(isRoomLeftByLastOwner(page.rooms, 'owned', failure)).toBe(true);
    });

    it('has not left the room it is to return to, although it names none while its presence is away', async () => {
        const page = await openPageIn('owned');
        const away = server.snapshot('owned', []);
        await publishRoomSnapshots([{
            ...away,
            causalRevision: { ...away.causalRevision, presenceRevision: away.causalRevision.presenceRevision + 1 },
            group: { ...away.group, presenceVersion: away.causalRevision.presenceRevision + 1 }
        }]);
        server.keepsPresence = true;

        const failure = await readLeaveFailure(page);

        expect(failure).toMatchObject({ status: 403 });
        expect(page.rooms.current()).toBeUndefined();
        expect(isRoomLeftByLastOwner(page.rooms, 'owned', failure)).toBe(false);
    });

    it.each([
        { answer: 'ended its presence', keepsPresence: false, isLeft: true },
        { answer: 'still lists its presence', keepsPresence: true, isLeft: false }
    ])('stops showing a room whose copy expired when it leaves, and has left it: $isLeft, when the server $answer', async ({ keepsPresence, isLeft }) => {
        const page = await openPageIn('owned');
        const leftAtMs = Date.now() + 61_000;
        vi.spyOn(Date, 'now').mockReturnValue(leftAtMs);
        expect(page.rooms.state()).toMatchObject({ currentRoomId: undefined, shownRoom: { group: { groupId: 'owned' } } });
        server.keepsPresence = keepsPresence;

        const failure = await readLeaveFailure(page);

        expect(failure).toMatchObject({ status: 403 });
        expect(page.rooms.state().shownRoom).toBeUndefined();
        expect(isRoomLeftByLastOwner(page.rooms, 'owned', failure)).toBe(isLeft);
    });

    it.each([400, 409, 429, 503])('has not left the room when the server answers %i to the leave', async (status) => {
        const page = await openPageIn('owned');
        await readLeaveFailure(page);

        expect(isRoomLeftByLastOwner(page.rooms, 'owned', new ApiHttpError('PUT', '/members/owner', status, 'failed'))).toBe(false);
    });

    it('is out although another tab of the player is still in the room', async () => {
        const page = await openPageIn('owned');
        server.present.add(OTHER_TAB);

        await expect(page.rooms.leave()).rejects.toMatchObject({ status: 403 });

        expect(page.rooms.current()).toBeUndefined();
    });

    it('ends a wait for the room\'s direct connections long before its limit', async () => {
        const page = await openPageIn('owned');
        const startedAtMs = performance.now();
        const waiting = page.rtc.waitForRoom({ ...scope, groupId: 'owned' }, { minReadyPeers: 1, connect: false, timeoutMs: 2_000 });

        await expect(page.rooms.leave()).rejects.toMatchObject({ status: 403 });
        await waiting;

        expect(performance.now() - startedAtMs).toBeLessThan(1_500);
    });

    it.each<Readonly<{ name: string; prepare: (served: OwnedRoomServer) => void; }>>([
        { name: 'still lists the presence', prepare: (served) => void (served.keepsPresence = true) },
        { name: 'is an error', prepare: (served) => void (served.disconnectFailure = 409) },
        { name: 'says that there is no such presence', prepare: (served) => void (served.disconnectFailure = 404) }
    ])('keeps naming the room when the answer to its disconnect $name', async ({ prepare }) => {
        const page = await openPageIn('owned');
        prepare(server);
        const named = recordNamedRooms(page);

        await expect(page.rooms.leave()).rejects.toThrow();

        expect(named).toEqual(['owned']);
        expect(page.rooms.current()?.group.groupId).toBe('owned');
    });

    it.each<Readonly<{ name: string; fail: (served: OwnedRoomServer) => void; }>>([
        { name: 'answers 503', fail: (served) => void (served.leaveFailure = 503) },
        { name: 'answers 429', fail: (served) => void (served.leaveFailure = 429) },
        { name: 'does not answer in time', fail: (served) => void served.holdRefusal() }
    ])('keeps the room, and can leave it again, when the server ended its presence but $name to the leave', async ({ fail }) => {
        const page = await openPageIn('owned');
        server.keepsOwner = false;
        fail(server);
        const named = recordNamedRooms(page);

        await expect(page.rooms.leave({ timeoutMs: 200 })).rejects.toThrow();

        expect(named).toEqual(['owned']);
        expect(page.rooms.selected()?.groupId).toBe('owned');
        server.leaveFailure = undefined;
        await page.rooms.leave();
        expect(page.rooms.current()).toBeUndefined();
        expect(page.rooms.selected()).toBeUndefined();
    });

    it('keeps the room when it hears no more of its leave because it stopped waiting', async () => {
        const page = await openPageIn('owned');
        const refusal = server.holdRefusal();
        const stop = new AbortController();
        const stopped = expect(page.rooms.leave({ signal: stop.signal })).rejects.toThrow();
        await refusal.asked;

        stop.abort();
        await stopped;

        expect(page.rooms.current()?.group.groupId).toBe('owned');
        expect(page.rooms.selected()?.groupId).toBe('owned');
    });

    it('leaves two rooms at once, each only when its own refusal arrives', async () => {
        const page = await openPageIn('owned');
        await page.rooms.join('next', { scope, leaveCurrent: false });
        const refusals = { owned: server.holdRefusal('owned'), next: server.holdRefusal('next') };
        const named = recordNamedRooms(page);
        const ownedRefused = expect(page.rooms.leave({ roomId: 'owned', scope })).rejects.toMatchObject({ status: 403 });
        const nextRefused = expect(page.rooms.leave({ roomId: 'next', scope })).rejects.toMatchObject({ status: 403 });
        await Promise.all([refusals.owned.asked, refusals.next.asked]);

        refusals.owned.release();
        await ownedRefused;
        expect(named).toEqual(['next']);
        expect(page.rooms.selected()?.groupId).toBe('next');

        refusals.next.release();
        await nextRefused;
        expect(named).toEqual(['next', undefined]);
        expect(page.rooms.selected()).toBeUndefined();
    });

    it('stays in the room it entered again before the refusal arrived', async () => {
        const page = await openPageIn('owned');
        const refusal = server.holdRefusal();
        const leaving = page.rooms.leave();
        const refused = expect(leaving).rejects.toMatchObject({ status: 403 });
        await refusal.asked;
        await page.rooms.join('owned', { scope });
        const named = recordNamedRooms(page);

        refusal.release();
        await refused;

        expect(named).not.toContain(undefined);
        expect(page.rooms.current()?.group.groupId).toBe('owned');
        expect(page.rooms.selected()?.groupId).toBe('owned');
    });

    it('stays in the room it entered again and is leaving once more, until that leave has ended its presence', async () => {
        const page = await openPageIn('owned');
        const refusal = server.holdRefusal();
        const firstRefused = expect(page.rooms.leave()).rejects.toMatchObject({ status: 403 });
        await refusal.asked;
        await page.rooms.join('owned', { scope });
        const disconnect = server.holdDisconnect();
        const secondRefused = expect(page.rooms.leave()).rejects.toMatchObject({ status: 403 });
        await disconnect.asked;

        refusal.release();
        await firstRefused;
        expect(page.rooms.current()?.group.groupId).toBe('owned');

        disconnect.release();
        await secondRefused;
        expect(page.rooms.current()).toBeUndefined();
    });

    it.each<Readonly<{ change: string; run: (page: RallarFacade) => Promise<object>; }>>([
        { change: 'join', run: async (page) => await page.rooms.join('next', { scope }) },
        {
            change: 'create and switch',
            run: async (page) => await page.rooms.createAndSwitch({ displayName: 'next', groupId: 'next', scope })
        }
    ])('stays in the next room after a $change, and is not back in the owned one when it loses the next', async ({ run }) => {
        const page = await openPageIn('owned');

        await expect(run(page)).rejects.toMatchObject({ name: 'RallarRoomSwitchPartialFailureError' });
        expect(page.rooms.current()?.group.groupId).toBe('next');

        const named = recordNamedRooms(page);
        const next = server.snapshot('next', []);
        await publishRoomSnapshots([
            page.rooms.list().find((room) => room.roomId === 'owned')!.snapshot,
            { ...next, members: [], memberCount: 0 }
        ]);

        expect(named.at(0)).toBe('next');
        expect(named).not.toContain('owned');
        expect(page.rooms.current()).toBeUndefined();
    });

    it('tells an ordinary member that it is in no room only after the whole leave', async () => {
        const page = await openPageIn('owned');
        server.keepsOwner = false;
        const named = recordNamedRooms(page);

        await page.rooms.leave();

        expect(named).toEqual(['owned', undefined, undefined]);
        expect(page.rooms.selected()).toBeUndefined();
    });
});

async function readLeaveFailure(page: RallarFacade): Promise<Error> {
    return await page.rooms.leave().then(() => {
        throw new Error('The leave was not refused.');
    }, toError);
}

/** What the page names from now on, first the room it names already. */
function recordNamedRooms(page: RallarFacade): readonly (string | undefined)[] {
    const named: (string | undefined)[] = [];
    onTestFinished(page.rooms.onChange((state) => void named.push(state.currentRoomRef?.groupId)));
    return named;
}

async function openPageIn(room: string): Promise<RallarFacade> {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    const page = createRallarFacade();
    page.setDefaults(scope);
    onTestFinished(async () => await page.disconnect());
    await page.rooms.join(room, { scope });
    expect(page.rooms.current()?.group.groupId).toBe(room);
    return page;
}

interface HeldAnswer {
    readonly asked: Promise<void>;
    readonly release: () => void;
}

/** Ends a presence although it keeps the member; its answer to that has the causal revision the page already holds. */
class OwnedRoomServer {
    /** The sessions present beside this page's. */
    readonly present = new Set<string>();
    keepsOwner = true;
    keepsPresence = false;
    disconnectFailure: number | undefined;
    leaveFailure: number | undefined;
    private generationId = 'generation-session-1';
    private presenceRevision = 1;
    private readonly holds = new Map<string, Readonly<{ ask: () => void; released: Promise<void>; }>>();

    holdRefusal(room = 'owned'): HeldAnswer {
        return this.hold(`/groups/${room}/members/`);
    }

    holdDisconnect(): HeldAnswer {
        return this.hold('/disconnect/');
    }

    snapshot(room: string, sessionIds: readonly string[]): GroupSnapshot {
        const { clientId } = runtime.session;
        const snapshot = createRoomSnapshot(room, ['session-1']);
        const [presence] = snapshot.activeSessions;
        return {
            ...snapshot,
            causalRevision: { ...snapshot.causalRevision, presenceRevision: this.presenceRevision },
            group: { ...snapshot.group, presenceVersion: this.presenceRevision },
            onlineMemberCount: sessionIds.length > 0 ? 1 : 0,
            activeSessions: sessionIds.map((sessionId) => ({
                ...presence,
                principalId: clientId,
                sessionId,
                generationId: sessionId === 'session-1' ? this.generationId : `generation-${sessionId}`,
                expiresAtEpochMs: Date.now() + 120_000
            }))
        };
    }

    async answer(url: string, init?: RequestInit): Promise<Response> {
        const body = init?.body === undefined ? {} : requireRecord(JSON.parse(String(init.body)), 'Request');
        const room = /\/groups\/([^/?]+)/.exec(url)?.[1] ?? String(body.groupId);
        await this.passHold(url);
        if (url.includes('/disconnect/')) {
            return this.disconnectFailure === undefined
                ? Response.json(this.snapshot(room, this.keepsPresence ? ['session-1', ...this.present] : [...this.present]))
                : new Response('failed', { status: this.disconnectFailure });
        }
        if (url.includes('/members/') && this.leaveFailure !== undefined) {
            return new Response('failed', { status: this.leaveFailure });
        }
        if (url.includes('/members/') && this.keepsOwner) {
            return Response.json({ error: 'Cannot remove the last active owner' }, { status: 403 });
        }
        if (url.includes('/members/')) {
            const left = this.snapshot(room, [...this.present]);
            return Response.json({
                ...left,
                causalRevision: { ...left.causalRevision, groupRevision: left.causalRevision.groupRevision + 1 },
                group: { ...left.group, snapshotVersion: left.causalRevision.groupRevision + 1 }
            });
        }
        if (typeof body.generationId === 'string') {
            this.generationId = body.generationId;
            this.presenceRevision++;
        }
        const entered = this.snapshot(room, ['session-1', ...this.present]);
        return Response.json(entered, {
            headers: {
                'cache-control': 'no-store',
                'rallar-state-source': 'durable',
                'rallar-group-revision': String(entered.causalRevision.groupRevision),
                'rallar-presence-revision': String(entered.causalRevision.presenceRevision)
            }
        });
    }

    /** The next request of this kind waits for its release. */
    private hold(path: string): HeldAnswer {
        const asked = Promise.withResolvers<void>();
        const released = Promise.withResolvers<void>();
        this.holds.set(path, { ask: asked.resolve, released: released.promise });
        return { asked: asked.promise, release: released.resolve };
    }

    private async passHold(url: string): Promise<void> {
        const held = [...this.holds].find(([path]) => url.includes(path));
        if (held) {
            this.holds.delete(held[0]);
            held[1].ask();
            await held[1].released;
        }
    }
}
