// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    applyRelicCommand,
    createRelicGame,
    RELIC_PROTOCOL_VERSION,
    toPublicRelicSnapshot,
    type RelicPublicSnapshot
} from '@relic-hunters/mod.ts';
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { BrowserActivity } from '@shared-web/browser/browser-activity.ts';

import type { GroupDirectoryPage } from '@shared/api/group-directory/group-directory-types.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { requireRelicCommandApplied } from '../../../packages/tests/relic-hunters/require-relic-command-applied.ts';
import type { RelicHuntersRuntime } from '../src/game/relic-hunters-runtime.ts';
import { isRelicReloadSafePoint } from '../src/is-relic-reload-safe-point.ts';
import { createRuntime, playingTournamentSnapshot, RelicRuntimeBackend, relicSnapshot } from './relic-runtime-backend.ts';

const SUSPENDED = 'server-clock-ended: Browser page suspension invalidated its server clock.';
const REPLACED = 'connection-replaced';
/** Longer than the 15 minutes a page keeps trying, by one wait between attempts. */
const LONGER_THAN_ANY_RETURN_MS = 15 * 60_000 + 8_000;
const INTERRUPTED_ROOM_CHANGE = 'Changing rooms was interrupted. Choose the room again if you are not in it.';
const ROOM_SCOPE = { applicationId: 'rallar-server', workspaceId: 'default' };

describe('a Relic Hunters tab the platform disconnected', () => {
    let visibility: DocumentVisibilityState;
    let backend: RelicRuntimeBackend;
    beforeEach(() => {
        visibility = 'visible';
        vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
        backend = new RelicRuntimeBackend();
        backend.activity = new BrowserActivity();
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    async function startInExpedition(): Promise<RelicHuntersRuntime> {
        backend.deliverSnapshot(expedition('room-1', 'alice-session', 20));
        const runtime = createRuntime(backend);
        await runtime.start();
        expect(runtime.getState()).toMatchObject({ roomId: 'room-1', snapshot: { updatedAtEpochMs: 20 } });
        return runtime;
    }

    function setVisibility(next: DocumentVisibilityState): void {
        visibility = next;
        document.dispatchEvent(new Event('visibilitychange'));
    }

    function hidePage(): void {
        setVisibility('hidden');
        backend.disconnect(SUSPENDED);
    }

    /** Every later room entry fails with the error, until the test replaces the operation. */
    function failEntries(error: Error): string[] {
        const attempts: string[] = [];
        backend.enterRoom = async (roomId) => {
            attempts.push(roomId);
            throw error;
        };
        return attempts;
    }

    async function waitUntilBack(runtime: RelicHuntersRuntime): Promise<void> {
        await vi.waitFor(() =>
            expect(runtime.getState()).toMatchObject({
                roomId: 'room-1',
                error: undefined,
                diagnostics: { middlewareConnected: true, commandInFlight: undefined }
            })
        );
        await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('ready'));
    }

    it('keeps the expedition on screen while hidden, sends nothing, and enters its room again when shown', async () => {
        const runtime = await startInExpedition();
        hidePage();
        expect(runtime.getState()).toMatchObject({
            connectionState: 'rejoining',
            roomId: 'room-1',
            snapshot: { updatedAtEpochMs: 20 }
        });
        await runtime.getState().submitAction({ kind: 'search' }, { plannedGameId: 'room-1:20', round: 1 });
        await runtime.getState().joinRoom('room-2');
        await runtime.getState().refreshRooms();
        expect(backend.commands).toEqual([]);
        expect(runtime.getState()).toMatchObject({ connectionState: 'rejoining', roomId: 'room-1' });

        setVisibility('visible');
        await waitUntilBack(runtime);
        await runtime.getState().takeKeeper();
        expect(backend.commands).toMatchObject([{ roomId: 'room-1', command: { kind: 'take-keeper' } }]);
    });

    describe('left by its player while no server answers', () => {
        async function leaveWhileAway(expedition = joinedExpedition('room-1', 'alice-session')): Promise<RelicHuntersRuntime> {
            const runtime = await startInExpedition();
            backend.deliverSnapshot(expedition);
            const rooms = backend.roomState();
            const admitted = backend.enterRoom;
            failEntries(new Error('The network is unreachable.'));
            backend.disconnect(SUSPENDED);
            await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('rejoining'));
            await runtime.getState().leaveRoom();
            backend.enterRoom = admitted;
            // The platform still names the room its player was in.
            backend.setRooms(rooms);
            return runtime;
        }

        /** The rooms the server is told of from here on. */
        function observeLeaves(): string[] {
            const left: string[] = [];
            const leaveRoom = backend.leaveRoom.bind(backend);
            backend.leaveRoom = async (roomId) => {
                left.push(roomId);
                await leaveRoom(roomId);
            };
            return left;
        }

        it('is out of its room at once, and withdraws and leaves on the server once connected', async () => {
            const left = observeLeaves();
            const runtime = await leaveWhileAway();
            expect(runtime.getState()).toMatchObject({
                connectionState: 'rejoining',
                roomId: undefined,
                snapshot: undefined
            });
            expect(left).toEqual([]);

            await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('connected'));
            expect(backend.commands).toMatchObject([{ roomId: 'room-1', command: { kind: 'leave-expedition' } }]);
            expect(left).toEqual(['room-1']);
            expect(runtime.getState()).toMatchObject({ roomId: undefined, error: undefined });
        });

        it('leaves a playing tournament match on the server once connected, and sends the game no command', async () => {
            const left = observeLeaves();
            const runtime = await leaveWhileAway(playingTournamentSnapshot('room-1', backend.session!.clientId));
            expect(runtime.getState()).toMatchObject({ connectionState: 'rejoining', roomId: undefined });

            await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('connected'));
            expect(left).toEqual(['room-1']);
            expect(backend.commands).toEqual([]);
            expect(runtime.getState()).toMatchObject({ roomId: undefined, error: undefined });
        });

        it('is out of its room at once while the platform still reconnects the socket', async () => {
            const runtime = await startInExpedition();
            const enterRoom = failEntries(new Error('The network is unreachable.'));
            backend.isSocketOpen = () => false;
            await runtime.getState().leaveRoom();

            expect(runtime.getState()).toMatchObject({ connectionState: 'rejoining', roomId: undefined });
            await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('connected'));
            expect(runtime.getState().roomId).toBeUndefined();
            expect(enterRoom).toEqual([]);
        });

        it('tells the server again when it was too busy, and stays out of the room', async () => {
            const leaveRoom = backend.leaveRoom.bind(backend);
            let calls = 0;
            backend.leaveRoom = async (roomId) => {
                calls += 1;
                if (calls === 1) {
                    throw new Error('The server did not confirm that you left the room. Try again.', {
                        cause: new ApiHttpError('PUT', '/members/hunter', 503, 'Unavailable')
                    });
                }
                await leaveRoom(roomId);
            };
            const runtime = await leaveWhileAway();
            await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('connected'), { timeout: 3_000 });
            expect(calls).toBe(2);
            expect(runtime.getState()).toMatchObject({ roomId: undefined, error: undefined });
        });

        it.each([
            { moment: 'the connection then ends', end: () => hidePage() },
            { moment: 'the platform still reconnects the socket', end: () => void (backend.isSocketOpen = () => false) },
            { moment: 'the socket still counts as open', end: () => undefined }
        ])('is told again when the network is lost during the leave and $moment', async ({ end }) => {
            const runtime = await startInExpedition();
            const rooms = backend.roomState();
            const leaveRoom = backend.leaveRoom.bind(backend);
            const lost = Promise.withResolvers<void>();
            let calls = 0;
            backend.leaveRoom = async (roomId) => {
                calls += 1;
                await (calls === 1 ? lost.promise : leaveRoom(roomId));
            };
            void runtime.getState().leaveRoom();
            await vi.waitFor(() => expect(calls).toBe(1));
            // Nothing answers until the page is shown again.
            setVisibility('hidden');
            end();
            lost.reject(new TypeError('Failed to fetch'));
            await vi.waitFor(() => expect(runtime.getState()).toMatchObject({ connectionState: 'rejoining', roomId: undefined }));
            await new Promise((resolve) => setTimeout(resolve, 0));
            backend.setRooms(rooms);
            setVisibility('visible');

            await vi.waitFor(() => expect(calls).toBe(2), { timeout: 3_000 });
            await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('connected'));
            expect(runtime.getState()).toMatchObject({ roomId: undefined, error: undefined });
        });

        it('is told again when the connection ended while its player was withdrawn from the expedition', async () => {
            const runtime = await startInExpedition();
            const rooms = backend.roomState();
            const left = observeLeaves();
            const fetchSnapshot = backend.fetchSnapshot;
            const reading = Promise.withResolvers<void>();
            const answer = Promise.withResolvers<void>();
            backend.fetchSnapshot = async (roomId) => {
                reading.resolve();
                await answer.promise;
                return await fetchSnapshot(roomId);
            };
            const leaving = runtime.getState().leaveRoom();
            await reading.promise;
            hidePage();
            backend.setRooms(rooms);
            answer.resolve();
            await leaving;
            setVisibility('visible');

            await vi.waitFor(() => expect(left).toEqual(['room-1']));
            await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('connected'));
            expect(runtime.getState().roomId).toBeUndefined();
        });

        it('stays out, without a message, when the connection ends again before the server took it', async () => {
            const leaveRoom = backend.leaveRoom.bind(backend);
            const first = Promise.withResolvers<void>();
            let calls = 0;
            backend.leaveRoom = async (roomId) => {
                calls += 1;
                await (calls === 1 ? first.promise : leaveRoom(roomId));
            };
            const runtime = await leaveWhileAway();
            const rooms = backend.roomState();
            await vi.waitFor(() => expect(calls).toBe(1), { timeout: 3_000 });
            backend.disconnect(SUSPENDED);
            backend.setRooms(rooms);
            first.reject(new Error('The connection was cancelled.'));

            await vi.waitFor(() => expect(calls).toBe(2), { timeout: 3_000 });
            await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('connected'));
            expect(runtime.getState()).toMatchObject({ roomId: undefined, error: undefined });
        });

        it.each(['before', 'while'])(
            'is forgotten when its player chooses the room again %s the server is asked, and the expedition goes on',
            async (moment) => {
                const left = observeLeaves();
                const runtime = await startInExpedition();
                backend.deliverSnapshot(joinedExpedition('room-1', 'alice-session'));
                const fetchSnapshot = backend.fetchSnapshot;
                setVisibility('hidden');
                backend.disconnect(SUSPENDED);
                await runtime.getState().leaveRoom();
                if (moment === 'before') {
                    chooseRoom('room-1');
                }
                else {
                    backend.fetchSnapshot = async (roomId) => {
                        backend.fetchSnapshot = fetchSnapshot;
                        chooseRoom('room-1');
                        return await fetchSnapshot(roomId);
                    };
                }
                setVisibility('visible');
                await waitUntilBack(runtime);
                expect(left).toEqual([]);
                expect(backend.commands).toEqual([]);
            }
        );

        it.each(['room-1', 'room-2'])('never lands after its player has entered %s, chosen while the request runs', async (chosen) => {
            const order: string[] = [];
            const answer = Promise.withResolvers<void>();
            const runtime = await leaveWhileAway();
            const leaveRoom = backend.leaveRoom.bind(backend);
            const enterRoom = backend.enterRoom.bind(backend);
            backend.leaveRoom = async (roomId) => {
                order.push(`leave ${roomId} asked`);
                await answer.promise;
                await leaveRoom(roomId);
                order.push(`leave ${roomId} done`);
            };
            backend.enterRoom = async (...entry) => {
                order.push(`enter ${chosen}`);
                return await enterRoom(...entry);
            };
            await vi.waitFor(() => expect(order).toEqual(['leave room-1 asked']));

            chooseRoom(chosen);
            await new Promise((resolve) => setTimeout(resolve, 50));
            expect(order).toEqual(['leave room-1 asked']);
            answer.resolve();
            await vi.waitFor(() => expect(runtime.getState()).toMatchObject({ connectionState: 'ready', roomId: chosen }));
            expect(order.slice(0, 3)).toEqual(['leave room-1 asked', 'leave room-1 done', `enter ${chosen}`]);
        });

        it.each([
            {
                answer: 'took it before and reads no expedition to a player who is out',
                refuse: () => {
                    backend.fetchSnapshot = async () => {
                        throw new Error('Failed to load expedition: 403', {
                            cause: new ApiHttpError('GET', '/games/room-1/snapshot', 403, '')
                        });
                    };
                }
            },
            {
                answer: 'has no such room any more',
                refuse: () => {
                    backend.leaveRoom = async () => {
                        backend.setRooms({ rooms: [], members: [] });
                        throw new ApiHttpError('PUT', '/members/hunter', 404, 'Group not found: room-1');
                    };
                }
            }
        ])('is done, without a message, when the server $answer', async ({ refuse }) => {
            const runtime = await leaveWhileAway();
            refuse();
            await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('connected'));
            expect(runtime.getState()).toMatchObject({ roomId: undefined, error: undefined });
        });

        it('is told when its player only looks at a session of the room', async () => {
            const left = observeLeaves();
            const runtime = await startInExpedition();
            setVisibility('hidden');
            backend.disconnect(SUSPENDED);
            await runtime.getState().leaveRoom();
            chooseRoom('room-1', 'preview-session');
            setVisibility('visible');
            await vi.waitFor(() => expect(left).toEqual(['room-1']));
        });

        it('is forgotten when its player signs out', async () => {
            const left = observeLeaves();
            const runtime = await leaveWhileAway();
            const session = backend.session!;
            await runtime.getState().logout();
            backend.signIn(session);
            await vi.waitFor(() => expect(runtime.getState().diagnostics.middlewareConnected).toBe(true));
            await runtime.getState().joinRoom('room-1');
            left.length = 0;
            hidePage();
            setVisibility('visible');
            await vi.waitFor(() => expect(runtime.getState().diagnostics.middlewareConnected).toBe(true));
            expect(left).toEqual([]);
        });

        it('is forgotten when another tab takes the connection, which shows the room there', async () => {
            const left = observeLeaves();
            const runtime = await leaveWhileAway();
            backend.disconnect('connection-replaced');
            expect(runtime.getState().connectionState).toBe('replaced');
            runtime.getState().reconnect();
            await vi.waitFor(() => expect(runtime.getState().diagnostics.middlewareConnected).toBe(true));
            expect(left).toEqual([]);
        });

        it('is back in its room, with the reason, when the server does not confirm it', async () => {
            backend.leaveRoom = async () => {
                throw new Error('The server did not confirm that you left the room. Try again.');
            };
            const runtime = await leaveWhileAway();
            await vi.waitFor(() => expect(runtime.getState().roomId).toBe('room-1'));
            expect(runtime.getState().error).toBe('The server did not confirm that you left the room. Try again.');
        });
    });

    it('shows what happened meanwhile, such as another hunter who took over as Keeper', async () => {
        const runtime = await startInExpedition();
        hidePage();
        backend.deliverSnapshot(expedition('room-1', 'bob-session', 60));
        setVisibility('visible');
        await waitUntilBack(runtime);
        await vi.waitFor(() => expect(runtime.getState().snapshot?.updatedAtEpochMs).toBe(60));
    });

    it('returns to a room it entered through a lobby action, which room entry had not saved', async () => {
        const runtime = await startInExpedition();
        backend.roomEntry.cancel();
        hidePage();
        setVisibility('visible');
        await waitUntilBack(runtime);
    });

    it('returns to its own room after the invitation it opened was refused', async () => {
        const runtime = await startInExpedition();
        const admitted = backend.enterRoom;
        failEntries(new ApiHttpError('POST', '/join', 403, 'This room is closed.'));
        backend.roomEntry.enter({
            intent: 'join',
            roomRef: { ...ROOM_SCOPE, groupId: 'closed-room' },
            joinCode: null,
            participation: 'preserve'
        });
        await vi.waitFor(() => expect(backend.roomEntry.getState().status).toBe('failed'));
        backend.enterRoom = admitted;
        hidePage();
        setVisibility('visible');
        await waitUntilBack(runtime);
    });

    it('can act after a command that was in flight when the page was hidden', async () => {
        const runtime = await startInExpedition();
        backend.sendRestCommand = () => new Promise<RelicPublicSnapshot>(() => undefined);
        void runtime.getState().takeKeeper();
        await vi.waitFor(() => expect(runtime.getState().diagnostics.commandInFlight).toBe('take-keeper'));
        hidePage();
        setVisibility('visible');
        await waitUntilBack(runtime);
    });

    it('leaves the room after the command that was in flight when its player chose to leave', async () => {
        const runtime = await startInExpedition();
        const command = Promise.withResolvers<undefined>();
        const sendRestCommand = backend.sendRestCommand.bind(backend);
        backend.sendRestCommand = () => command.promise;
        const left: string[] = [];
        const leaveRoom = backend.leaveRoom.bind(backend);
        backend.leaveRoom = async (roomId) => {
            left.push(roomId);
            await leaveRoom(roomId);
        };
        void runtime.getState().takeKeeper();
        await vi.waitFor(() => expect(runtime.getState().diagnostics.commandInFlight).toBe('take-keeper'));
        const leaving = runtime.getState().leaveRoom();
        expect(runtime.getState()).toMatchObject({ error: undefined, diagnostics: { commandInFlight: 'leave-expedition' } });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(left).toEqual([]);

        backend.sendRestCommand = sendRestCommand;
        command.resolve(undefined);
        await leaving;
        expect(left).toEqual(['room-1']);
        expect(runtime.getState()).toMatchObject({ roomId: undefined, error: undefined });
    });

    it.each(['takeKeeper', 'joinExpedition'] as const)('leaves the room once connected when the connection ended before %s did', async (send) => {
        const runtime = await startInExpedition();
        const command = Promise.withResolvers<RelicPublicSnapshot>();
        const sendRestCommand = backend.sendRestCommand.bind(backend);
        const sent = Promise.withResolvers<void>();
        backend.sendRestCommand = () => {
            sent.resolve();
            return command.promise;
        };
        void runtime.getState()[send]();
        await sent.promise;
        expect(runtime.getState().diagnostics.commandInFlight).toBeDefined();
        const left: string[] = [];
        backend.leaveRoom = async (roomId) => {
            left.push(roomId);
        };
        backend.fetchSnapshot = async () => undefined;
        const leaving = runtime.getState().leaveRoom();
        hidePage();
        await new Promise((resolve) => setTimeout(resolve, 0));
        setVisibility('visible');
        // The page is on its way back before the command fails.
        await new Promise((resolve) => setTimeout(resolve, 0));
        backend.sendRestCommand = sendRestCommand;
        command.reject(new TypeError('Failed to fetch'));
        await leaving;
        await vi.waitFor(() => expect(left).toEqual(['room-1']));
        expect(runtime.getState()).toMatchObject({ roomId: undefined, snapshot: undefined });
    });

    it('leaves the room once connected when the connection ended before joinExpedition was sent', async () => {
        const runtime = await startInExpedition();
        const told: string[] = [];
        const sendRestCommand = backend.sendRestCommand.bind(backend);
        backend.sendRestCommand = (request) => {
            told.push(request.command.kind);
            return sendRestCommand(request);
        };
        backend.leaveRoom = async (roomId) => {
            told.push(roomId);
        };
        backend.fetchSnapshot = async () => undefined;
        void runtime.getState().joinExpedition();
        const leaving = runtime.getState().leaveRoom();
        hidePage();
        expect(told).toEqual([]);

        await new Promise((resolve) => setTimeout(resolve, 0));
        setVisibility('visible');
        await leaving;
        await vi.waitFor(() => expect(told).toEqual(['join-expedition', 'room-1']));
        expect(runtime.getState()).toMatchObject({ roomId: undefined, snapshot: undefined });
    });

    it('does not enter the room again when the page was hidden while its player left', async () => {
        const runtime = await startInExpedition();
        backend.roomEntry.returnTo({ ...ROOM_SCOPE, groupId: 'room-1' }, 'client-1');
        await vi.waitFor(() => expect(backend.roomEntry.getState().status).toBe('entered'));
        backend.leaveRoom = () => new Promise<void>(() => undefined);
        void runtime.getState().leaveRoom();
        await vi.waitFor(() => expect(runtime.getState().diagnostics.commandInFlight).toBe('leave-expedition'));
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('connected'));
        expect(runtime.getState()).toMatchObject({ roomId: undefined, snapshot: undefined });
    });

    it('says why when the room is closed to its player, who is connected without it', async () => {
        const runtime = await startInExpedition();
        const attempts = failEntries(new ApiHttpError('POST', '/join', 403, 'This room is closed.'));
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('connected'));
        expect(runtime.getState()).toMatchObject({ roomId: undefined, snapshot: undefined });
        expect(backend.roomEntry.getState().failure?.message).toBeTruthy();
        expect(attempts).toEqual(['room-1']);
    });

    it('waits as long as a rate limit states before it tries again', async () => {
        const runtime = await startInExpedition();
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const attempts = failEntries(
            new ApiHttpError('POST', '/join', 429, 'Too many requests', new Headers({ 'Retry-After': '30' }))
        );
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(attempts).toHaveLength(1));
        await vi.advanceTimersByTimeAsync(25_000);
        expect(attempts).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(attempts).toHaveLength(2);
        expect(runtime.getState().connectionState).toBe('rejoining');
    });

    it('says so when it could not return, and returns when its player asks', async () => {
        const runtime = await startInExpedition();
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const admitted = backend.enterRoom;
        failEntries(new Error('The network is unreachable.'));
        hidePage();
        setVisibility('visible');
        await vi.advanceTimersByTimeAsync(5 * 60_000);
        expect(runtime.getState().connectionState).toBe('rejoining');
        await vi.advanceTimersByTimeAsync(LONGER_THAN_ANY_RETURN_MS - 5 * 60_000);
        expect(runtime.getState()).toMatchObject({
            connectionState: 'rejoin-failed',
            error: 'Could not enter the room. Check your connection and retry.'
        });

        backend.enterRoom = admitted;
        runtime.getState().reconnect();
        await vi.advanceTimersByTimeAsync(100);
        await waitUntilBack(runtime);
    });

    it('leaves the connection to the tab that took it until its player asks for it', async () => {
        const runtime = await startInExpedition();
        const entries: string[] = [];
        const admitted = backend.enterRoom;
        backend.enterRoom = async (roomId) => {
            entries.push(roomId);
            return await admitted(roomId);
        };
        vi.useFakeTimers({ shouldAdvanceTime: true });
        backend.disconnect(REPLACED);
        setVisibility('hidden');
        setVisibility('visible');
        await vi.advanceTimersByTimeAsync(LONGER_THAN_ANY_RETURN_MS);
        expect(runtime.getState().connectionState).toBe('replaced');
        expect(entries).toEqual([]);

        runtime.getState().reconnect();
        await vi.advanceTimersByTimeAsync(100);
        await waitUntilBack(runtime);
        expect(entries).toEqual(['room-1']);
    });

    it('stays signed out when its player signs out while it is away', async () => {
        const runtime = await startInExpedition();
        vi.useFakeTimers({ shouldAdvanceTime: true });
        hidePage();
        backend.signOut();
        setVisibility('visible');
        await vi.advanceTimersByTimeAsync(LONGER_THAN_ANY_RETURN_MS);
        expect(runtime.getState()).toMatchObject({ connectionState: 'signed-out', error: undefined });
    });

    it('finishes a first connect that failed because the page was hidden', async () => {
        const start = backend.start.bind(backend);
        const connecting = Promise.withResolvers<void>();
        backend.start = async () => {
            await connecting.promise;
            throw new Error('The page was hidden.');
        };
        const runtime = createRuntime(backend);
        const started = runtime.start();
        setVisibility('hidden');
        connecting.resolve();
        await started;
        expect(runtime.getState()).toMatchObject({ connectionState: 'rejoining', error: undefined });
        backend.start = start;
        setVisibility('visible');
        await waitUntilBack(runtime);
    });

    it.each([
        ['did not answer', new TypeError('Failed to fetch')],
        ['could not use its database', new Error('Not connected.', { cause: new ApiHttpError('GET', '/time', 503, 'Down') })]
    ])('finishes a first connect, without a press, that failed because the server %s', async (_, failure) => {
        const start = backend.start.bind(backend);
        backend.start = async () => {
            throw failure;
        };
        const runtime = createRuntime(backend);
        await runtime.start();
        expect(runtime.getState()).toMatchObject({ connectionState: 'rejoining', error: undefined });
        backend.start = start;
        await waitUntilBack(runtime);
    });

    it.each([401, 403, 404, 409])('says at once that the server refused its first connect with %d', async (status) => {
        let connects = 0;
        backend.start = async () => {
            connects += 1;
            throw new ApiHttpError('POST', '/ws/ticket', status, 'Refused');
        };
        const runtime = createRuntime(backend);
        await runtime.start();
        expect(runtime.getState().connectionState).not.toBe('rejoining');
        expect(runtime.getState().error).toBeDefined();
        expect(connects).toBe(1);
    });

    it('returns once when it is hidden again while it returns', async () => {
        const runtime = await startInExpedition();
        const admitted = backend.enterRoom;
        const stalled = Promise.withResolvers<void>();
        const entries: string[] = [];
        backend.enterRoom = async (roomId) => {
            entries.push(roomId);
            if (entries.length === 1) {
                await stalled.promise;
                throw new Error('The page was hidden.');
            }
            return await admitted(roomId);
        };
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(entries).toHaveLength(1));
        hidePage();
        setVisibility('visible');
        await waitUntilBack(runtime);
        stalled.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(runtime.getState()).toMatchObject({ connectionState: 'ready', roomId: 'room-1' });
        expect(entries).toEqual(['room-1', 'room-1']);
    });

    function chooseRoom(groupId: string, intent: 'join' | 'preview-session' = 'join'): void {
        backend.roomEntry.enter({ intent, roomRef: { ...ROOM_SCOPE, groupId }, joinCode: null, participation: 'preserve' });
    }

    /** An expedition its player has joined, which only Leave expedition ends. */
    async function startInUnfinishedExpedition(): Promise<RelicHuntersRuntime> {
        backend.deliverSnapshot(joinedExpedition('room-1', 'alice-session'));
        const runtime = createRuntime(backend);
        await runtime.start();
        expect(runtime.getState().snapshot?.players).toHaveLength(1);
        return runtime;
    }

    it('returns to its own room after another room could not be reached', async () => {
        const runtime = await startInExpedition();
        const admitted = backend.enterRoom;
        const attempts = failEntries(new Error('The server is away.'));
        chooseRoom('room-2');
        await vi.waitFor(() => expect(backend.roomEntry.getState().status).toBe('failed'));
        attempts.length = 0;
        backend.enterRoom = async (roomId) => {
            attempts.push(roomId);
            return await admitted(roomId);
        };
        hidePage();
        setVisibility('visible');
        await waitUntilBack(runtime);
        expect(attempts).toEqual(['room-1']);
    });

    it('returns to its expedition when a scheduled session is open beside it', async () => {
        const runtime = await startInExpedition();
        chooseRoom('scheduled-session', 'preview-session');
        await vi.waitFor(() => expect(backend.roomEntry.getState().status).toBe('preview'));
        hidePage();
        setVisibility('visible');
        await waitUntilBack(runtime);
    });

    it.each(['while hidden', 'while it returns'])('keeps an unfinished expedition when another room is chosen %s', async (moment) => {
        const runtime = await startInUnfinishedExpedition();
        const admitted = backend.enterRoom;
        const stalled = Promise.withResolvers<void>();
        const entries: string[] = [];
        backend.enterRoom = async (roomId) => {
            entries.push(roomId);
            if (moment === 'while it returns' && entries.length === 1) {
                await stalled.promise;
            }
            return await admitted(roomId);
        };
        hidePage();
        if (moment === 'while hidden') {
            chooseRoom('room-2');
        }
        setVisibility('visible');
        if (moment === 'while it returns') {
            await vi.waitFor(() => expect(entries).toEqual(['room-1']));
            chooseRoom('room-2');
            stalled.resolve();
        }
        await vi.waitFor(() =>
            expect(runtime.getState().error).toBe(
                'Use Leave expedition before entering or watching another expedition.'
            )
        );
        expect(runtime.getState()).toMatchObject({ roomId: 'room-1', diagnostics: { middlewareConnected: true } });
        expect(entries).not.toContain('room-2');
    });

    it('names Leave room to a competitor who chooses another room while the page is hidden', async () => {
        backend.deliverSnapshot(playingTournamentSnapshot('room-1', backend.session!.clientId));
        const runtime = createRuntime(backend);
        await runtime.start();
        hidePage();
        chooseRoom('room-2');
        setVisibility('visible');
        await vi.waitFor(() => expect(runtime.getState().error).toBe('Use Leave room before entering or watching another expedition.'));
        expect(runtime.getState().roomId).toBe('room-1');
    });

    it('goes to another room chosen while hidden when nothing keeps its player', async () => {
        const runtime = await startInExpedition();
        hidePage();
        chooseRoom('room-2');
        setVisibility('visible');
        await vi.waitFor(() => expect(runtime.getState()).toMatchObject({ roomId: 'room-2', connectionState: 'ready' }));
    });

    it.each([
        { change: 'joining', start: (runtime: RelicHuntersRuntime) => runtime.getState().joinRoom('room-2') },
        { change: 'watching', start: (runtime: RelicHuntersRuntime) => runtime.getState().joinRoom('room-2', 'spectator') },
        { change: 'creating', start: (runtime: RelicHuntersRuntime) => runtime.getState().createRoom('open') }
    ])('returns to its own room and says so when hidden while $change another', async ({ start }) => {
        const runtime = await startInExpedition();
        const entries: string[] = [];
        const admitted = backend.enterRoom;
        backend.joinRoom = () => new Promise<void>(() => undefined);
        backend.createRoom = () => new Promise<GroupSnapshot>(() => undefined);
        backend.enterRoom = async (roomId) => {
            entries.push(roomId);
            return await admitted(roomId);
        };
        void start(runtime);
        await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('joining-room'));
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(runtime.getState().error).toBe(INTERRUPTED_ROOM_CHANGE));
        expect(runtime.getState()).toMatchObject({ roomId: 'room-1', diagnostics: { middlewareConnected: true } });
        expect(entries).toEqual(['room-1']);
        hidePage();
        setVisibility('visible');
        await waitUntilBack(runtime);
    });

    it('says that a room change was interrupted before its player can choose the room again', async () => {
        const runtime = await startInExpedition();
        const join = backend.joinRoom.bind(backend);
        backend.joinRoom = () => new Promise<void>(() => undefined);
        void runtime.getState().joinRoom('room-2');
        await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('joining-room'));
        const directory = Promise.withResolvers<GroupDirectoryPage>();
        backend.listDirectory = () => directory.promise;
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(runtime.getState()).toMatchObject({ roomId: 'room-1', connectionState: 'ready' }));
        expect(runtime.getState().error).toBe(INTERRUPTED_ROOM_CHANGE);
        backend.joinRoom = join;
        await runtime.getState().joinRoom('room-2');
        directory.resolve({ entries: [], nextCursor: null });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(runtime.getState()).toMatchObject({ roomId: 'room-2', connectionState: 'ready', error: undefined });
    });

    it('still says so when the page is hidden again before it is back', async () => {
        const runtime = await startInExpedition();
        backend.joinRoom = () => new Promise<void>(() => undefined);
        void runtime.getState().joinRoom('room-2');
        await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('joining-room'));
        hidePage();
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(runtime.getState().error).toBe(INTERRUPTED_ROOM_CHANGE));
    });

    it('returns to the room it entered while the leave of another was unanswered', async () => {
        const runtime = await startInExpedition();
        const leaving = Promise.withResolvers<void>();
        backend.leaveRoom = () => {
            leaving.resolve();
            return new Promise<void>(() => undefined);
        };
        void runtime.getState().leaveRoom();
        await leaving.promise;
        backend.setRooms({ rooms: [], members: [] });
        // Its expedition is read once the leave has ended.
        void runtime.getState().joinRoom('room-2');
        await vi.waitFor(() => expect(runtime.getState().roomId).toBe('room-2'));
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(runtime.getState()).toMatchObject({ connectionState: 'connected', roomId: 'room-2' }));
    });

    it('does not return to the second of two rooms it was leaving when only the first leave was answered', async () => {
        const runtime = await startInExpedition();
        const answers: PromiseWithResolvers<void>[] = [];
        backend.withParticipationLock = async (_roomId, _sessionId, run) => await run();
        backend.leaveRoom = async () => {
            const answer = Promise.withResolvers<void>();
            answers.push(answer);
            await answer.promise;
        };
        const first = runtime.getState().leaveRoom();
        await vi.waitFor(() => expect(answers).toHaveLength(1));
        backend.setRooms({ rooms: [], members: [] });
        await runtime.getState().joinRoom('room-2');
        void runtime.getState().leaveRoom();
        await vi.waitFor(() => expect(answers).toHaveLength(2));
        answers[0]?.resolve();
        await first;
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(runtime.getState().diagnostics.middlewareConnected).toBe(true));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(runtime.getState().roomId).toBeUndefined();
    });

    it('takes the message away once its player enters the room by a link', async () => {
        const runtime = await startInExpedition();
        backend.joinRoom = () => new Promise<void>(() => undefined);
        void runtime.getState().joinRoom('room-2');
        await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('joining-room'));
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(runtime.getState()).toMatchObject({ connectionState: 'ready', error: INTERRUPTED_ROOM_CHANGE }));
        chooseRoom('room-2');
        await vi.waitFor(() => expect(runtime.getState()).toMatchObject({ roomId: 'room-2', error: undefined }));
    });

    it('does not return to the room it was leaving once the platform reported it as left', async () => {
        const runtime = await startInExpedition();
        const leaving = Promise.withResolvers<void>();
        backend.leaveRoom = () => {
            leaving.resolve();
            return new Promise<void>(() => undefined);
        };
        void runtime.getState().leaveRoom();
        await leaving.promise;
        backend.setRooms({ rooms: [], members: [] });
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(runtime.getState().diagnostics.middlewareConnected).toBe(true));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(runtime.getState().roomId).toBeUndefined();
    });

    it('stays out of a room it was leaving when the join before that leave ends meanwhile', async () => {
        const runtime = await startInExpedition();
        const hydration = Promise.withResolvers<RelicPublicSnapshot>();
        const reading = Promise.withResolvers<void>();
        const read = backend.fetchSnapshot;
        backend.fetchSnapshot = async () => {
            backend.fetchSnapshot = read;
            reading.resolve();
            return await hydration.promise;
        };
        const joining = runtime.getState().joinRoom('room-2');
        await reading.promise;
        backend.deliverSnapshot(relicSnapshot('room-2', 30));
        await vi.waitFor(() => expect(runtime.getState().snapshot?.roomId).toBe('room-2'));
        backend.leaveRoom = () => new Promise<void>(() => undefined);
        void runtime.getState().leaveRoom();
        await vi.waitFor(() => expect(runtime.getState().diagnostics.commandInFlight).toBe('leave-expedition'));
        hydration.resolve(relicSnapshot('room-2', 20));
        await joining;
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(runtime.getState().diagnostics.middlewareConnected).toBe(true));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(runtime.getState().roomId).toBeUndefined();
    });

    it.each(['room-1', 'room-2'])('enters %s from a link opened while it was leaving room-1', async (destination) => {
        const runtime = await startInExpedition();
        backend.leaveRoom = () => new Promise<void>(() => undefined);
        void runtime.getState().leaveRoom();
        await vi.waitFor(() => expect(runtime.getState().diagnostics.commandInFlight).toBe('leave-expedition'));
        chooseRoom(destination);
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(runtime.getState()).toMatchObject({ roomId: destination, connectionState: 'ready' }));
    });

    it('returns to its own room when a scheduled session is opened while it returns', async () => {
        const runtime = await startInExpedition();
        const admitted = backend.enterRoom;
        const stalled = Promise.withResolvers<void>();
        const entries: string[] = [];
        backend.enterRoom = async (roomId) => {
            entries.push(roomId);
            await stalled.promise;
            return await admitted(roomId);
        };
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(entries).toHaveLength(1));
        chooseRoom('scheduled-session', 'preview-session');
        stalled.resolve();
        await waitUntilBack(runtime);
    });

    it('says only that its own room is closed when that keeps it from another room too', async () => {
        const runtime = await startInUnfinishedExpedition();
        failEntries(new ApiHttpError('POST', '/join', 403, 'This room is closed.'));
        hidePage();
        chooseRoom('room-2');
        setVisibility('visible');
        await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('connected'));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(runtime.getState()).toMatchObject({ roomId: undefined, error: undefined });
        expect(backend.roomEntry.getState().status).toBe('failed');
    });

    it('returns to its own room after another refused it before the page was hidden', async () => {
        const runtime = await startInExpedition();
        backend.joinRoom = async () => {
            throw new Error('This room is full.');
        };
        await runtime.getState().joinRoom('room-2');
        hidePage();
        setVisibility('visible');
        await waitUntilBack(runtime);
    });

    it.each(['connection', 'room entry'])('tries again when its %s never answers', async (stalled) => {
        const runtime = await startInExpedition();
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const start = backend.start.bind(backend);
        const enter = backend.enterRoom;
        if (stalled === 'connection') {
            backend.start = () => {
                backend.start = start;
                return new Promise(() => undefined);
            };
        }
        else {
            backend.enterRoom = () => {
                backend.enterRoom = enter;
                return new Promise(() => undefined);
            };
        }
        hidePage();
        setVisibility('visible');
        await vi.advanceTimersByTimeAsync(29_000);
        expect(runtime.getState().connectionState).toBe('rejoining');
        await vi.advanceTimersByTimeAsync(3_000);
        await waitUntilBack(runtime);
    });

    it('enters the room of a link once another session signs in while it is away', async () => {
        const runtime = await startInExpedition();
        hidePage();
        backend.signIn({ ...backend.session!, sessionId: 'alice-newer-session' });
        backend.openLink('room-2');
        setVisibility('visible');
        await vi.waitFor(() => expect(runtime.getState()).toMatchObject({ roomId: 'room-2', connectionState: 'ready' }));
    });

    it('returns to the room it could not leave', async () => {
        const runtime = await startInExpedition();
        backend.leaveRoom = async () => {
            throw new Error('Cannot remove the last owner');
        };
        await runtime.getState().leaveRoom();
        hidePage();
        setVisibility('visible');
        await waitUntilBack(runtime);
    });

    it('returns to its room after its player signed out during an earlier leave', async () => {
        const runtime = await startInExpedition();
        const session = backend.session!;
        backend.leaveRoom = () => new Promise<void>(() => undefined);
        void runtime.getState().leaveRoom();
        await vi.waitFor(() => expect(runtime.getState().diagnostics.commandInFlight).toBe('leave-expedition'));
        await runtime.getState().logout();
        backend.signIn(session);
        await waitUntilBack(runtime);
        hidePage();
        setVisibility('visible');
        await waitUntilBack(runtime);
    });

    it('plays on as the newer session when its user signed in again in another tab', async () => {
        const runtime = await startInExpedition();
        hidePage();
        backend.session = { ...backend.session!, sessionId: 'alice-newer-session' };
        setVisibility('visible');
        await waitUntilBack(runtime);
        await runtime.getState().takeKeeper();
        expect(runtime.getState().session?.sessionId).toBe('alice-newer-session');
        expect(backend.commands).toHaveLength(1);
    });

    it('tries again when its user signs in again in another tab during an attempt', async () => {
        const runtime = await startInExpedition();
        const start = backend.start.bind(backend);
        backend.start = async () => {
            backend.start = start;
            backend.session = { ...backend.session!, sessionId: 'alice-newer-session' };
            return await start();
        };
        hidePage();
        setVisibility('visible');
        await waitUntilBack(runtime);
        expect(runtime.getState().session?.sessionId).toBe('alice-newer-session');
    });

    it('stays connected when what it reads after returning takes longer than an attempt may', async () => {
        const runtime = await startInExpedition();
        vi.useFakeTimers({ shouldAdvanceTime: true });
        backend.initializeGame = () => new Promise(() => undefined);
        backend.fetchSnapshot = () => new Promise(() => undefined);
        hidePage();
        setVisibility('visible');
        await vi.advanceTimersByTimeAsync(100);
        const phases: string[] = [];
        expect(runtime.getState().connectionState).toBe('connected');
        runtime.subscribe(() => phases.push(runtime.getState().connectionState));
        await vi.advanceTimersByTimeAsync(60_000);
        expect(phases).not.toContain('rejoining');
        expect(runtime.getState().connectionState).toBe('connected');
    });

    it('leaves the connection to a tab that takes it while this one returns', async () => {
        const runtime = await startInExpedition();
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const attempts = failEntries(new Error('The network is unreachable.'));
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(attempts).toHaveLength(1));
        backend.disconnect(REPLACED);
        await vi.advanceTimersByTimeAsync(LONGER_THAN_ANY_RETURN_MS);
        expect(attempts).toHaveLength(1);
        expect(runtime.getState().connectionState).toBe('replaced');
    });

    it('enters the room of a link opened after its player signed out while it was away', async () => {
        const runtime = await startInExpedition();
        const session = backend.session!;
        hidePage();
        backend.signOut();
        expect(runtime.getState().connectionState).toBe('signed-out');
        backend.openLink('room-2');
        setVisibility('visible');
        backend.signIn(session);
        await vi.waitFor(() => expect(runtime.getState()).toMatchObject({ roomId: 'room-2', connectionState: 'ready' }));
    });

    it('keeps the expedition on screen while the platform reports no room before the room is entered', async () => {
        const runtime = await startInExpedition();
        const start = backend.start.bind(backend);
        const entry = Promise.withResolvers<void>();
        const admitted = backend.enterRoom;
        backend.start = async () => {
            const started = await start();
            queueMicrotask(() => backend.setRooms({ rooms: [], members: [] }));
            return started;
        };
        backend.enterRoom = async (roomId) => {
            backend.setRooms({ rooms: [], members: [] });
            await entry.promise;
            return await admitted(roomId);
        };
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(backend.roomEntry.getState().status).toBe('joining'));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(runtime.getState()).toMatchObject({ roomId: 'room-1', snapshot: { updatedAtEpochMs: 20 } });
        entry.resolve();
        await waitUntilBack(runtime);
    });

    it.each(['rejoining', 'replaced', 'rejoin-failed'] as const)('does not reload itself while %s', (connectionState) => {
        expect(isRelicReloadSafePoint({ snapshot: undefined, playerId: undefined, connectionState })).toBe(false);
    });
});

/** An expedition of its Keeper and one hunter. */
function expedition(roomId: string, keeperId: string, atEpochMs: number): RelicPublicSnapshot {
    return { ...relicSnapshot(roomId, 20), adminPlayerId: keeperId, updatedAtEpochMs: atEpochMs };
}

function joinedExpedition(roomId: string, playerId: string): RelicPublicSnapshot {
    return toPublicRelicSnapshot(
        requireRelicCommandApplied(applyRelicCommand(createRelicGame(roomId, roomId, 1), {
            protocolVersion: RELIC_PROTOCOL_VERSION,
            gameId: roomId,
            username: 'Alice',
            kind: 'join-expedition'
        }, { senderId: playerId, now: 30, presentPlayerIds: [playerId] })).state
    );
}
