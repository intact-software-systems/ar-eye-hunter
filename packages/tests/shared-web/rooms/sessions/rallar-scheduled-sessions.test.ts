import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { SelectedViewWatch } from '@shared-web/browser/api/selected-view-watch.ts';
import { sendApiHttpRequest } from '@shared-web/browser/api/send-api-http-request.ts';
import { writeSelectedViewWatch } from '@shared-web/browser/api/write-selected-view-watch.ts';
import { startDefaultBrowserServerClockSession } from '@shared-web/browser/connection/server-clock/start-default-browser-server-clock-session.ts';
import type { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { RallarScheduledSessions } from '@shared-web/browser/rooms/sessions/rallar-scheduled-sessions.ts';
import { scheduledSessionHttpApi } from '@shared-web/browser/rooms/sessions/scheduled-session-http-api.ts';
import type { RallarAuthState } from '@shared-web/browser/session/rallar-auth-facade.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { decodeGroupSessionPreview } from '@shared/api/group-sessions/decode-group-session-preview.ts';
import { toGroupSessionTiming, type GroupSessionPage, type GroupSessionPreview } from '@shared/api/group-sessions/group-session-schedule.ts';
import { CommandTimedOutError } from '@shared/cache/Command.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

const scope = { applicationId: 'game', workspaceId: 'default' };
const ref = { ...scope, groupId: 'friday' };
const schedule = { revision: 1, startsAtEpochMs: 3_600_000, cancelledAtEpochMs: null };
const preview: GroupSessionPreview = {
    roomRef: ref,
    displayName: 'Friday',
    schedule,
    timing: toGroupSessionTiming(schedule, 1_000),
    serverNowEpochMs: 1_000,
    maxPlayers: 4,
    availableSeats: 3,
    participation: 'none',
    isOrganizer: false,
    canReserve: true,
    canEnter: false,
    admissionDenial: null
};
const alice: AuthSession = { clientId: 'alice', sessionId: 'alice-session', username: 'alice', accessToken: 'test', expiresAtEpochMs: 9_999_999_999_999 };
const cleanups: (() => void)[] = [];

async function offlineResponse(): Promise<Response> {
    throw new TypeError('Failed to fetch');
}

async function interruptedResponse(): Promise<Response> {
    return new Response(
        new ReadableStream({
            pull(controller) {
                controller.error(new TypeError('Response interrupted'));
            }
        })
    );
}

function delayedClockResponse(delayMs: number): () => Promise<Response> {
    return async () => {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        return Response.json({ serverPeerId: 'server', serverNowEpochMs: Date.now(), build: null });
    };
}

async function readClockConnection(signal: AbortSignal): Promise<string> {
    const session = await startDefaultBrowserServerClockSession({
        baseUrl: 'https://api.example.test',
        serverPeerId: 'server',
        readSocket: () => undefined,
        dropSilentSocket: () => {},
        signal,
        renewalDiagnostics: () => {},
        serverBuildSink: () => {}
    });
    await session.close();
    return 'connection-2';
}

afterEach(() => {
    cleanups.splice(0).forEach((cleanup) => cleanup());
    vi.useRealTimers();
});

interface ScheduleTestApi {
    readonly list: Mock<RallarScheduledSessions.Api['list']>;
    readonly read: Mock<RallarScheduledSessions.Api['read']>;
    readonly create: Mock<RallarScheduledSessions.Api['create']>;
    readonly change: Mock<RallarScheduledSessions.Api['change']>;
}
interface ScheduleTestWatch {
    readonly select: Mock<SelectedViewWatch['select']>;
    readonly release: Mock<SelectedViewWatch['release']>;
}
function createScheduleTestApi(): ScheduleTestApi {
    return {
        list: vi.fn(() => Promise.resolve({ sessions: [preview], nextKey: null })),
        read: vi.fn(() => Promise.resolve(preview)),
        create: vi.fn(() => Promise.resolve(ref)),
        change: vi.fn(() => Promise.resolve())
    };
}

class ScheduleBrowserFixture {
    readonly owner: RallarScheduledSessions;
    readonly api = createScheduleTestApi();
    readonly readConnectionGeneration = vi.fn<RallarScheduledSessions.Dependencies['readConnectionGeneration']>(() => Promise.resolve('connection-1'));
    readonly watch: ScheduleTestWatch = {
        select: vi.fn(() => Promise.resolve()),
        release: vi.fn(() => Promise.resolve())
    };
    private session: AuthSession | undefined = alice;
    private active = true;
    private entryState: RallarRoomEntry.State = { status: 'idle', destination: null, principalId: null, failure: null };
    private readonly changes = new SynchronousNotifications<void>((error) => {
        throw error;
    });
    private readonly activity = new SynchronousNotifications<void>((error) => {
        throw error;
    });
    private readonly authChanges = new SynchronousNotifications<RallarAuthState>((error) => {
        throw error;
    });
    private readonly entryChanges = new SynchronousNotifications<RallarRoomEntry.State>((error) => {
        throw error;
    });
    readonly enter = vi.fn((destination: RallarRoomEntry.DestinationInput) => {
        this.entryState = {
            status: 'pending',
            destination: { ...destination, preserveCurrentMembership: destination.preserveCurrentMembership ?? false },
            principalId: null,
            failure: null
        };
        this.entryChanges.publishLatest(this.entryState);
        return this.entryState;
    });
    readonly enterScheduledLobby = vi.fn(() => this.entryState);

    constructor() {
        this.owner = new RallarScheduledSessions({
            auth: { session: () => this.session, onChange: (listener) => this.authChanges.subscribe(listener).unsubscribe },
            entry: {
                getState: () => this.entryState,
                onChange: (listener) => this.entryChanges.subscribe(listener).unsubscribe,
                enter: this.enter,
                enterScheduledLobby: this.enterScheduledLobby
            },
            api: this.api,
            activity: { isActive: () => this.active, onChange: (listener) => this.activity.subscribe(listener).unsubscribe },
            watch: this.watch,
            readConnectionGeneration: this.readConnectionGeneration,
            onChanged: (listener) => this.changes.subscribe(listener).unsubscribe,
            timers: createDefaultTimers(),
            createId: () => crypto.randomUUID()
        }, { scope });
        cleanups.push(() => this.owner.stop());
    }

    notifyChange(): void {
        this.changes.publishLatest(undefined);
    }

    useHttpWatch(): void {
        const watch = new SelectedViewWatch({
            createId: () => crypto.randomUUID(),
            change: (input) => writeSelectedViewWatch({ ...scope, family: 'session-preview' }, input)
        });
        this.watch.select.mockImplementation((input) => watch.select(input));
    }

    changeActivity(value: boolean): void {
        this.active = value;
        this.activity.publishLatest(undefined);
    }

    changeAuth(next: AuthSession | undefined): void {
        this.session = next;
        this.authChanges.publishLatest({ authenticated: next !== undefined, reason: next ? 'login' : 'logout', session: next });
    }
}

describe('scheduled-session browser ownership', () => {
    it('confirms a reviewed standby invitation after a refresh while requiring fresh review of a different queue release', async () => {
        const test = new ScheduleBrowserFixture();
        const invitation = { ...preview, standbyOpen: true, participation: 'waiting' as const };
        test.api.list.mockResolvedValue({ sessions: [invitation], nextKey: null });
        await test.owner.start();
        const reviewed = test.owner.getState().sessions[0]!;
        test.api.list.mockResolvedValue({ sessions: [{ ...invitation, serverNowEpochMs: 1_010 }], nextKey: null });
        await test.owner.refresh();
        const confirmed = { ...invitation, participation: 'standby-waiting' as const };
        test.api.change.mockImplementation(async () => {
            test.api.list.mockResolvedValue({ sessions: [confirmed], nextKey: null });
        });
        await test.owner.act('confirm-standby', null, reviewed);
        expect(test.owner.getState().sessions).toEqual([confirmed]);
        const switched = { ...invitation, previousStandbyRoom: { ...ref, groupId: 'other' } };
        test.api.list.mockResolvedValue({ sessions: [switched], nextKey: null });
        await test.owner.refresh();
        await test.owner.act('confirm-standby', null, reviewed);
        expect(test.owner.getState().sessions).toEqual([switched]);
    });
    it('discards a standby decision rendered before the account session ended', async () => {
        const test = new ScheduleBrowserFixture();
        const invitation = { ...preview, standbyOpen: true, participation: 'waiting' as const };
        test.api.list.mockResolvedValue({ sessions: [invitation], nextKey: null });
        await test.owner.start();
        const previous = test.owner.getState().sessions[0]!;
        test.owner.stop();
        test.changeAuth({ ...alice, clientId: 'bob', sessionId: 'bob-session' });
        test.api.list.mockResolvedValue({ sessions: [{ ...invitation }], nextKey: null });
        await test.owner.start();
        test.api.change.mockImplementation(async () => {
            test.api.list.mockResolvedValue({ sessions: [{ ...invitation, participation: 'standby-waiting' }], nextKey: null });
        });
        await test.owner.act('confirm-standby', null, previous);
        expect(test.owner.getState().sessions[0]?.participation).toBe('waiting');
    });
    it('tells a list that was not read from an empty one', async () => {
        const test = new ScheduleBrowserFixture();
        expect(test.owner.getState()).toMatchObject({ sessions: [], sessionsRead: false });
        test.api.list.mockRejectedValueOnce(new ApiHttpError('GET', '/sessions', 503, 'Unavailable'));
        await test.owner.start();
        expect(test.owner.getState()).toMatchObject({
            sessions: [],
            sessionsRead: false,
            error: 'No answer from the server. Check your connection and try again.'
        });
        test.api.list.mockResolvedValue({ sessions: [], nextKey: null });
        await test.owner.refresh();
        expect(test.owner.getState()).toMatchObject({ sessions: [], sessionsRead: true, error: null });
    });
    it('does not poll and refreshes from a scoped notification or foreground restoration', async () => {
        vi.useFakeTimers();
        const test = new ScheduleBrowserFixture();
        const attendance = { checkedIn: 1, awaitingEntry: 0, offered: 0, waiting: 0, nextDeadlineEpochMs: preview.serverNowEpochMs };
        test.api.list.mockResolvedValueOnce({ sessions: [{ ...preview, attendance }], nextKey: null });
        await test.owner.start();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(test.api.list).toHaveBeenCalledOnce();
        const changed = { ...preview, displayName: 'Changed elsewhere' };
        test.api.list.mockResolvedValue({ sessions: [changed], nextKey: null });
        test.changeActivity(false);
        test.notifyChange();
        await vi.advanceTimersByTimeAsync(100);
        expect(test.api.list).toHaveBeenCalledOnce();
        test.changeActivity(true);
        await vi.advanceTimersByTimeAsync(0);
        expect(test.owner.getState().sessions).toEqual([changed]);
        test.api.list.mockResolvedValue({ sessions: [], nextKey: null });
        test.notifyChange();
        await vi.advanceTimersByTimeAsync(0);
        expect(test.owner.getState().sessions).toEqual([]);
    });

    it('registers the selected preview before reading its canonical state', async () => {
        const test = new ScheduleBrowserFixture();
        await test.owner.start();
        const registered = Promise.withResolvers<void>();
        const started = Promise.withResolvers<void>();
        test.watch.select.mockImplementationOnce(() => {
            started.resolve();
            return registered.promise;
        });
        const selecting = test.owner.select(ref);
        await started.promise;
        expect(test.api.read).not.toHaveBeenCalled();
        registered.resolve();
        await selecting;
        expect(test.owner.getState().selected).toEqual(preview);
        expect(test.watch.select).toHaveBeenCalledWith(expect.objectContaining({ resourceId: ref.groupId, session: alice }));
    });

    it('reads server authority once when the observed lobby boundary is reached', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(1_000);
        const test = new ScheduleBrowserFixture();
        test.api.list.mockImplementation(() =>
            Promise.resolve({
                sessions: [{ ...preview, timing: toGroupSessionTiming(schedule, Date.now()), serverNowEpochMs: Date.now() }],
                nextKey: null
            })
        );
        await test.owner.start();
        await vi.advanceTimersByTimeAsync(2_999_000);
        expect(test.api.list).toHaveBeenCalledTimes(2);
        expect(test.owner.getState().sessions[0]?.timing.phase).toBe('lobby');
    });

    it.each([
        { connection: 'connected', sample: null },
        { connection: 'slow clock', sample: delayedClockResponse(1_995) },
        { connection: 'clock HTTP 503', sample: async () => new Response(null, { status: 503 }) },
        { connection: 'clock offline', sample: offlineResponse },
        { connection: 'clock response interrupted', sample: interruptedResponse }
    ])('refreshes host attendance at the observed expiry without a session notice ($connection)', async ({ connection, sample }) => {
        vi.useFakeTimers();
        vi.setSystemTime(50_000);
        const test = new ScheduleBrowserFixture();
        const serverNowEpochMs = 3_100_000;
        const attendance = { checkedIn: 2, awaitingEntry: 0, offered: 1, waiting: 0, nextDeadlineEpochMs: serverNowEpochMs + 60_000 };
        const hosted = { ...preview, timing: toGroupSessionTiming(schedule, serverNowEpochMs), serverNowEpochMs, attendance };
        const directoryEntry = { ...preview, roomRef: { ...ref, groupId: 'another' } };
        test.api.list.mockResolvedValue({ sessions: [directoryEntry], nextKey: null });
        test.api.read.mockResolvedValueOnce(hosted).mockResolvedValue({
            ...hosted,
            serverNowEpochMs: attendance.nextDeadlineEpochMs,
            attendance: { ...attendance, offered: 0, nextDeadlineEpochMs: null }
        });
        await test.owner.start();
        await test.owner.select(ref);
        await vi.advanceTimersByTimeAsync(59_999);
        expect(test.owner.getState().selected?.attendance?.offered).toBe(1);
        if (sample) {
            const samples = vi.spyOn(globalThis, 'fetch').mockImplementation(sample);
            cleanups.push(() => samples.mockRestore());
            test.readConnectionGeneration.mockImplementationOnce(readClockConnection);
        }
        await vi.advanceTimersByTimeAsync(1);
        if (sample) {
            if (connection === 'slow clock') {
                await vi.advanceTimersByTimeAsync(12_000);
            }
            expect(test.owner.getState()).toMatchObject({
                sessions: [directoryEntry],
                selected: null,
                error: connection === 'slow clock' ? 'Your connection is too slow to play. Try again.' : expect.any(String)
            });
            await vi.advanceTimersByTimeAsync(24_000);
        }
        expect(test.owner.getState()).toMatchObject({ selected: { attendance: { offered: 0, nextDeadlineEpochMs: null } }, error: null });
        const reads = test.api.read.mock.calls.length;
        await vi.advanceTimersByTimeAsync(30_000);
        expect(test.api.read).toHaveBeenCalledTimes(reads);
    });

    it.each([
        { delayMs: 1_995, error: 'Your connection is too slow to play. Try again.' },
        { delayMs: 2_500, error: 'Command timed out after 2000 ms' }
    ])('identifies the current room for read-only attendance while a $delayMs ms clock sample blocks the preview', async ({ delayMs, error }) => {
        vi.useFakeTimers();
        vi.setSystemTime(1_000);
        const test = new ScheduleBrowserFixture();
        const attendance = { checkedIn: 2, awaitingEntry: 0, offered: 1, waiting: 0, nextDeadlineEpochMs: 61_000 };
        const hosted = { ...preview, attendance, canEnter: true };
        test.api.list.mockResolvedValue({ sessions: [hosted], nextKey: null });
        test.api.read.mockResolvedValue(hosted);
        await test.owner.start();
        await test.owner.select(ref);
        const expired = {
            ...hosted,
            serverNowEpochMs: 61_000,
            attendance: { ...attendance, offered: 0, nextDeadlineEpochMs: null }
        };
        test.api.list.mockResolvedValue({ sessions: [expired], nextKey: null });
        const samples = vi.spyOn(globalThis, 'fetch').mockImplementation(delayedClockResponse(delayMs));
        cleanups.push(() => samples.mockRestore());
        test.readConnectionGeneration.mockImplementation(readClockConnection);
        await vi.advanceTimersByTimeAsync(90_000);
        expect(test.owner.getState()).toMatchObject({
            sessions: [expired],
            selected: null,
            reconnectingRoom: ref,
            error
        });
        test.readConnectionGeneration.mockResolvedValue('connection-2');
        test.api.read.mockRejectedValue(new ApiHttpError('GET', '/session', 403, 'Forbidden'));
        const refused = test.owner.refresh();
        await vi.advanceTimersByTimeAsync(10_000);
        await refused;
        expect(test.owner.getState()).not.toHaveProperty('reconnectingRoom');
        expect(test.owner.getState().selected).toBeNull();
    });

    it('does not treat a watch registration timeout as clock recovery', async () => {
        vi.useFakeTimers();
        const test = new ScheduleBrowserFixture();
        await test.owner.start();
        await test.owner.select(ref);
        test.watch.select.mockRejectedValueOnce(new CommandTimedOutError(2_000));
        await test.owner.refresh();
        expect(test.owner.getState().selected).toBeNull();
        expect(test.owner.getState()).not.toHaveProperty('reconnectingRoom');
        await vi.advanceTimersByTimeAsync(30_000);
        expect(test.owner.getState().selected).toEqual(preview);
    });

    it.each([
        { failure: 'HTTP 401', response: new Response(null, { status: 401 }) },
        { failure: 'invalid JSON', response: new Response('{') },
        { failure: 'wrong peer', response: Response.json({ serverPeerId: 'another', serverNowEpochMs: 10_000, build: null }) }
    ])('keeps the account but stops preview retries on a public clock refusal ($failure)', async ({ response }) => {
        vi.useFakeTimers();
        const test = new ScheduleBrowserFixture();
        await test.owner.start();
        await test.owner.select(ref);
        const samples = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response);
        cleanups.push(() => samples.mockRestore());
        test.readConnectionGeneration.mockImplementationOnce(readClockConnection);
        await test.owner.refresh();
        await vi.advanceTimersByTimeAsync(30_000);
        expect(test.owner.getState()).toMatchObject({ selected: null, sessions: [preview], error: expect.any(String) });
    });

    it.each([
        ['watch', 'offline'],
        ['watch', 'interrupted'],
        ['read', 'offline'],
        ['read', 'interrupted']
    ])('recovers a selected preview after the %s exhausts transport retries (%s)', async (operation, fault) => {
        vi.useFakeTimers();
        const test = new ScheduleBrowserFixture();
        await test.owner.start();
        await test.owner.select(ref);
        if (operation === 'watch') {
            test.useHttpWatch();
        }
        else {
            test.api.read.mockImplementation(scheduledSessionHttpApi.read);
        }
        const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(
            fault === 'interrupted' ? interruptedResponse : offlineResponse
        );
        cleanups.push(() => requests.mockRestore());
        const refresh = test.owner.refresh();
        await vi.advanceTimersByTimeAsync(1_500);
        await refresh;
        expect(test.owner.getState()).toMatchObject({ selected: null, sessions: [preview], error: expect.any(String) });
        requests.mockImplementation(async (url) => {
            const requestId = String(url).split('/').at(-1);
            return Response.json(operation === 'read' ? preview : { status: 'applied', resourceId: ref.groupId, registrationId: requestId, requestId });
        });
        await vi.advanceTimersByTimeAsync(30_000);
        expect(test.owner.getState()).toMatchObject({ selected: preview, error: null });
    });

    it('connects again by itself, at growing intervals, when the preview could not reach the server to connect', async () => {
        vi.useFakeTimers();
        const test = new ScheduleBrowserFixture();
        await test.owner.start();
        await test.owner.select(ref);
        const lostAtMs = Date.now();
        const attemptedAtMs: number[] = [];
        let isOnline = false;
        const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
            attemptedAtMs.push(Date.now() - lostAtMs);
            return isOnline ? Promise.resolve(Response.json('connection-2')) : offlineResponse();
        });
        cleanups.push(() => requests.mockRestore());
        test.readConnectionGeneration.mockImplementation((signal) =>
            sendApiHttpRequest({
                baseUrl: 'https://api.example.test',
                path: '/connect',
                method: 'GET',
                body: undefined,
                options: { authSession: alice, signal }
            })
        );
        await test.owner.refresh();
        expect(test.owner.getState()).toMatchObject({ selected: null, sessions: [preview], error: 'Failed to fetch' });
        await vi.advanceTimersByTimeAsync(20_000);
        expect(attemptedAtMs).toEqual([0, 1_000, 3_000, 7_000, 15_000]);
        isOnline = true;
        await vi.advanceTimersByTimeAsync(30_000);
        expect(test.owner.getState()).toMatchObject({ selected: preview, error: null });
        expect(attemptedAtMs).toHaveLength(6);
    });

    it.each(['recover', 'stop', 'replace', 'refused'] as const)('limits preview recovery to the current authorized selection after %s', async (outcome) => {
        vi.useFakeTimers();
        const test = new ScheduleBrowserFixture();
        await test.owner.start();
        await test.owner.select(ref);
        const failure = new ApiHttpError('GET', '/session', outcome === 'refused' ? 403 : 503, 'Preview unavailable');
        test.api.read.mockRejectedValueOnce(failure);
        await test.owner.refresh();
        expect(test.owner.getState()).toMatchObject({ selected: null, sessions: [preview], error: failure.message });

        if (outcome === 'stop') {
            test.owner.stop();
        }
        if (outcome === 'replace') {
            const replacement = { ...preview, roomRef: { ...ref, groupId: 'replacement' } };
            test.api.read.mockResolvedValue(replacement);
            await test.owner.select(replacement.roomRef);
            expect(test.owner.getState().selected).toEqual(replacement);
        }
        const before = test.api.read.mock.calls.length;
        await vi.advanceTimersByTimeAsync(30_000);
        if (outcome === 'recover') {
            expect(test.owner.getState()).toMatchObject({ selected: preview, error: null });
        }
        else {
            expect(test.api.read).toHaveBeenCalledTimes(before);
        }
    });

    it.each(['wrong room', 'invalid payload'])('does not retry a rejected preview with %s', async (reason) => {
        vi.useFakeTimers();
        const test = new ScheduleBrowserFixture();
        await test.owner.start();
        await test.owner.select(ref);
        test.api.read.mockImplementation(async () =>
            reason === 'wrong room' ? { ...preview, roomRef: { ...ref, groupId: 'another' } } : decodeGroupSessionPreview({})
        );
        await test.owner.refresh();
        expect(test.owner.getState()).toMatchObject({ selected: null, sessions: [preview], error: expect.any(String) });
        const before = test.api.read.mock.calls.length;
        await vi.advanceTimersByTimeAsync(90_000);
        expect(test.api.read).toHaveBeenCalledTimes(before);
    });

    it('clears private sessions and uncertain writes when preview recovery loses account authority', async () => {
        vi.useFakeTimers();
        const test = new ScheduleBrowserFixture();
        await test.owner.start();
        await test.owner.select(ref);
        const submitted: RallarScheduledSessions.CreateRequest[] = [];
        test.api.create.mockImplementation(async ({ request }) => {
            submitted.push(request);
            throw new Error('Response lost');
        });
        const session = { displayName: 'Friday', startsAtEpochMs: schedule.startsAtEpochMs, maxPlayers: 4 };
        await test.owner.create(session);
        test.api.read.mockRejectedValueOnce(new ApiHttpError('GET', '/session', 503, 'Unavailable'))
            .mockRejectedValueOnce(new ApiHttpError('GET', '/session', 401, 'Expired'));
        await test.owner.refresh();
        expect(test.owner.getState()).toMatchObject({ selected: null, sessions: [preview], retryPending: true });
        await vi.advanceTimersByTimeAsync(30_000);
        expect(test.owner.getState()).toMatchObject({ selected: null, sessions: [], retryPending: false });
        await test.owner.retry();
        expect(submitted).toEqual([expect.objectContaining(session)]);
    });

    it.each(['watch', 'create', 'change'])('clears private state on a %s 401 without resubmitting the refused request', async (operation) => {
        const test = new ScheduleBrowserFixture();
        await test.owner.start();
        await test.owner.select(ref);
        const session = { displayName: 'Friday', startsAtEpochMs: schedule.startsAtEpochMs, maxPlayers: 4 };
        if (operation === 'watch') {
            test.useHttpWatch();
            test.api.create.mockRejectedValueOnce(new Error('Response lost'));
            await test.owner.create(session);
            expect(test.owner.getState().retryPending).toBe(true);
        }
        test.api.create.mockImplementation(scheduledSessionHttpApi.create);
        test.api.change.mockImplementation(scheduledSessionHttpApi.change);
        const responses: number[] = [];
        const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
            const status = responses.length === 0 ? 401 : 503;
            responses.push(status);
            return new Response(null, { status });
        });
        cleanups.push(() => requests.mockRestore());
        if (operation === 'watch') {
            await test.owner.refresh();
        }
        else if (operation === 'create') {
            await test.owner.create(session);
        }
        else {
            await test.owner.act('reserve');
        }
        const refused = test.owner.getState();
        await test.owner.retry();
        expect(refused).toMatchObject({ selected: null, sessions: [], retryPending: false });
        expect(responses).toEqual([401]);
    });

    it.each([
        { problem: 'malformed page', page: {} },
        { problem: 'wrong scope', page: { sessions: [{ ...preview, roomRef: { ...ref, workspaceId: 'another' } }], nextKey: null } },
        { problem: 'repeated cursor', page: { sessions: [preview], nextKey: 'again' } }
    ])('stops automatic directory reads after a $problem', async ({ page }) => {
        vi.useFakeTimers();
        const test = new ScheduleBrowserFixture();
        test.api.list.mockResolvedValueOnce({ sessions: [preview], nextKey: 'next' });
        await test.owner.start();
        test.api.list.mockImplementation(scheduledSessionHttpApi.list);
        const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(page));
        cleanups.push(() => requests.mockRestore());
        await test.owner.loadMore();
        const failed = test.owner.getState();
        expect(failed).toMatchObject({ sessions: [], error: expect.any(String) });
        requests.mockImplementation(async () => Response.json({ sessions: [preview], nextKey: null }));
        await vi.advanceTimersByTimeAsync(90_000);
        expect(test.owner.getState()).toEqual(failed);
        await test.owner.refresh();
        expect(test.owner.getState()).toMatchObject({ sessions: [preview], error: null });
    });

    it('automatically recovers the directory after transport retries run out', async () => {
        vi.useFakeTimers();
        const test = new ScheduleBrowserFixture();
        test.api.list.mockImplementation(scheduledSessionHttpApi.list);
        const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(offlineResponse);
        cleanups.push(() => requests.mockRestore());
        const start = test.owner.start();
        await vi.advanceTimersByTimeAsync(1_500);
        await start;
        expect(test.owner.getState()).toMatchObject({ sessions: [], error: expect.any(String) });
        requests.mockImplementation(async () => Response.json({ sessions: [preview], nextKey: null }));
        await vi.advanceTimersByTimeAsync(30_000);
        expect(test.owner.getState()).toMatchObject({ sessions: [preview], error: null });
    });

    it('does not postpone the lobby boundary when a local command fails just before it', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(1_000);
        const test = new ScheduleBrowserFixture();
        await test.owner.start();
        await test.owner.select(ref);
        await vi.advanceTimersByTimeAsync(2_998_000);
        test.api.change.mockRejectedValueOnce(new Error('Response lost'));
        await test.owner.act('reserve');
        const fresh = { ...preview, timing: toGroupSessionTiming(schedule, 3_000_000), serverNowEpochMs: 3_000_000 };
        test.api.list.mockResolvedValue({ sessions: [fresh], nextKey: null });
        test.api.read.mockResolvedValue(fresh);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(test.owner.getState().selected?.timing.phase).toBe('lobby');
    });

    it('keeps personal sessions current when the selected preview can no longer be watched', async () => {
        const test = new ScheduleBrowserFixture();
        await test.owner.start();
        await test.owner.select(ref);
        test.watch.select.mockRejectedValue(new Error('Preview no longer exists'));
        const other = { ...preview, roomRef: { ...ref, groupId: 'another' } };
        test.api.list.mockResolvedValue({ sessions: [other], nextKey: null });
        await test.owner.refresh();
        expect(test.owner.getState()).toMatchObject({ sessions: [other], selected: null, error: 'Preview no longer exists' });
    });

    it('does not shift a received page deadline while preview registration is waiting', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(2_999_000);
        const test = new ScheduleBrowserFixture();
        test.api.list.mockResolvedValueOnce({ sessions: [], nextKey: null }).mockImplementation(() =>
            Promise.resolve({
                sessions: [{ ...preview, timing: toGroupSessionTiming(schedule, Date.now()), serverNowEpochMs: Date.now() }],
                nextKey: null
            })
        );
        await test.owner.start();
        const registered = Promise.withResolvers<void>();
        const started = Promise.withResolvers<void>();
        test.watch.select.mockImplementationOnce(() => {
            started.resolve();
            return registered.promise;
        });
        const selecting = test.owner.select(ref);
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(10_000);
        registered.resolve();
        await selecting;
        await vi.advanceTimersByTimeAsync(0);
        expect(test.owner.getState().sessions[0]?.timing.phase).toBe('lobby');
    });

    it('covers a notification received while a personal directory read is in flight', async () => {
        const test = new ScheduleBrowserFixture();
        await test.owner.start();
        const entered = Promise.withResolvers<void>();
        const delayed = Promise.withResolvers<GroupSessionPage>();
        test.api.list.mockImplementationOnce(() => {
            entered.resolve();
            return delayed.promise;
        });
        const first = test.owner.refresh();
        await entered.promise;
        const updated = { ...preview, displayName: 'Rescheduled Friday' };
        test.api.list.mockResolvedValue({ sessions: [updated], nextKey: null });
        const covering = test.owner.refresh();
        delayed.resolve({ sessions: [preview], nextKey: null });
        await Promise.all([first, covering]);
        expect(test.owner.getState().sessions).toEqual([updated]);
    });

    it('loads personal sessions and previews without entering gameplay', async () => {
        const test = new ScheduleBrowserFixture();
        await test.owner.start();
        await test.owner.select(ref);
        expect(test.owner.getState()).toMatchObject({ sessions: [preview], selected: preview, error: null });
        expect(test.enter).toHaveBeenCalledWith({ intent: 'preview-session', roomRef: ref, joinCode: null, participation: 'player' });
        expect(test.enterScheduledLobby).not.toHaveBeenCalled();
        await test.owner.enterLobby();
        expect(test.enterScheduledLobby).not.toHaveBeenCalled();
        test.api.read.mockResolvedValue({ ...preview, timing: toGroupSessionTiming(schedule, 3_000_000), serverNowEpochMs: 3_000_000, canEnter: true });
        await test.owner.enterLobby();
        expect(test.enterScheduledLobby).toHaveBeenCalled();
    });

    it('ignores old account reads even when their transport ignores abort', async () => {
        const test = new ScheduleBrowserFixture();
        const delayed = Promise.withResolvers<GroupSessionPage>();
        const entered = Promise.withResolvers<void>();
        test.api.list.mockImplementationOnce(() => {
            entered.resolve();
            return delayed.promise;
        }).mockResolvedValue({ sessions: [], nextKey: null });
        const first = test.owner.start();
        await entered.promise;
        test.changeAuth({ ...alice, clientId: 'bob', sessionId: 'bob-session' });
        await test.owner.refresh();
        delayed.resolve({ sessions: [preview], nextKey: null });
        await first;
        expect(test.owner.getState().sessions).toEqual([]);
    });

    it.each(['destination', 'account'] as const)('does not enter a replacement %s after an old admission refresh finishes', async (replacement) => {
        const test = new ScheduleBrowserFixture();
        test.api.read.mockImplementation((roomRef) => Promise.resolve({ ...preview, roomRef, canEnter: true }));
        await test.owner.start();
        await test.owner.select(ref);
        const delayed = Promise.withResolvers<GroupSessionPage>();
        const entered = Promise.withResolvers<void>();
        test.api.list.mockImplementationOnce(() => {
            entered.resolve();
            return delayed.promise;
        });
        const entering = test.owner.enterLobby();
        await entered.promise;
        if (replacement === 'account') {
            test.changeAuth({ ...alice, clientId: 'bob', sessionId: 'bob-session' });
        }
        await test.owner.select({ ...ref, groupId: 'replacement' });
        expect(test.owner.getState().selected?.roomRef.groupId).toBe('replacement');
        delayed.resolve({ sessions: [preview], nextKey: null });
        await entering;
        expect(test.enterScheduledLobby).not.toHaveBeenCalled();
    });

    it('clears stale admission permission when its current refresh fails', async () => {
        const test = new ScheduleBrowserFixture();
        test.api.read.mockResolvedValue({ ...preview, canEnter: true });
        await test.owner.start();
        await test.owner.select(ref);
        test.api.read.mockRejectedValueOnce(new Error('Preview unavailable'));
        await test.owner.enterLobby();
        expect(test.owner.getState()).toMatchObject({ selected: null, error: 'Preview unavailable' });
        expect(test.enterScheduledLobby).not.toHaveBeenCalled();
    });

    it('retains loaded pages across refresh and rejects foreign room selection', async () => {
        const test = new ScheduleBrowserFixture();
        const second = { ...preview, roomRef: { ...ref, groupId: 'second' } };
        test.api.list.mockImplementation(({ after }) =>
            Promise.resolve(
                after === null ? { sessions: [preview], nextKey: 'page-two' } : { sessions: [second], nextKey: null }
            )
        );
        await test.owner.start();
        await test.owner.loadMore();
        await test.owner.refresh();
        expect(test.owner.getState().sessions).toEqual([preview, second]);
        await expect(test.owner.select({ ...ref, workspaceId: 'other' })).rejects.toThrow('scope');
    });

    it('retries an ambiguous write with the same identity and reviewed revision', async () => {
        const test = new ScheduleBrowserFixture();
        await test.owner.start();
        await test.owner.select(ref);
        test.api.change.mockRejectedValueOnce(new Error('Response lost'));
        await test.owner.act('reserve');
        expect(test.owner.getState()).toMatchObject({ retryPending: true, busy: false });
        await test.owner.retry();
        expect(test.api.change).toHaveBeenCalledTimes(2);
        expect(test.api.change.mock.calls[0]?.[0].request).toEqual(test.api.change.mock.calls[1]?.[0].request);
        expect(test.api.change.mock.calls[1]?.[0].request).toMatchObject({ action: 'reserve', expectedScheduleRevision: 1 });
        expect(test.owner.getState().retryPending).toBe(false);
    });

    it('deduplicates creation clicks and does not select the created room after logout', async () => {
        const test = new ScheduleBrowserFixture();
        await test.owner.start();
        const delayed = Promise.withResolvers<typeof ref>();
        test.api.create.mockReturnValue(delayed.promise);
        const input = { displayName: 'Friday', startsAtEpochMs: 3_600_000, maxPlayers: 4 };
        const first = test.owner.create(input);
        await test.owner.create(input);
        expect(test.api.create).toHaveBeenCalledOnce();
        test.changeAuth(undefined);
        delayed.resolve(ref);
        await first;
        expect(test.enter).not.toHaveBeenCalled();
        expect(test.owner.getState()).toMatchObject({ sessions: [], selected: null, busy: false });
    });

    it('reports a policy refusal without losing the loaded sessions or keeping the intent', async () => {
        const test = new ScheduleBrowserFixture();
        await test.owner.start();
        await test.owner.select(ref);
        test.api.change.mockRejectedValueOnce(new ApiHttpError('POST', '/session', 403, 'Only the organizer can cancel'));
        await test.owner.act('cancel');
        expect(test.owner.getState()).toMatchObject({ sessions: [preview], selected: preview, busy: false, retryPending: false });
        expect(test.owner.getState().error).toContain('Only the organizer can cancel');
    });
});

it('accepts the reviewed standby offer without entering and identifies the seat it will replace', async () => {
    const test = new ScheduleBrowserFixture();
    const previousSeatRoom = { ...scope, groupId: 'other-court' };
    let activeRoom = previousSeatRoom;
    test.enterScheduledLobby.mockImplementation(() => {
        activeRoom = ref;
        return { status: 'entered', destination: null, principalId: alice.clientId, failure: null };
    });
    test.api.read.mockResolvedValue({
        ...preview,
        standbyOpen: true,
        participation: 'standby-offered',
        offer: { revision: 7, expiresAtEpochMs: 9_000 },
        previousSeatRoom
    });
    await test.owner.start();
    await test.owner.select(ref);
    await test.owner.act('accept-standby');
    expect(test.api.change.mock.lastCall?.[0].request).toMatchObject({
        action: 'accept-standby',
        expectedScheduleRevision: 1,
        offerRevision: 7,
        previousSeatRoom
    });
    expect(activeRoom).toEqual(previousSeatRoom);
});
