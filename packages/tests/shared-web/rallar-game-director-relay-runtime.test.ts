import type {
    RallarDirectorRelayConfig,
    RallarDirectorRelayHandle,
    RallarDirectorRelaySendResult,
    RallarMessageOrderGap,
    RallarMessageOrderGapReason
} from '@shared-web/browser/rallar.ts';
import { RallarGameDirectorRelayRuntime } from '@shared-web/game/director/rallar-game-director-relay-runtime.ts';
import type { RallarGameEnvelope } from '@shared-web/game/envelopes.ts';
import type { RallarGameMatchConfig, RallarGameRallarFacade } from '@shared-web/game/match/rallar-game-match-contracts.ts';
import { describe, expect, it, vi } from 'vitest';
import { createGameRoomStateFixture } from './rallar-game-room-state-fixture.ts';

interface Payload {
    readonly value: string;
}
describe('RallarGameDirectorRelayRuntime', () => {
    it.each(
        [
            { scenario: 'an optional snapshot is absent', initialRole: 'member', nextRole: 'member', value: undefined },
            { scenario: 'the local session is watching', initialRole: 'spectator', nextRole: 'spectator', value: { value: 'world' } },
            { scenario: 'the local session becomes a watcher during the read', initialRole: 'member', nextRole: 'spectator', value: { value: 'world' } }
        ] as const
    )('does not publish or read director status when $scenario', async ({ initialRole, nextRole, value }) => {
        let role: 'member' | 'spectator' = initialRole;
        let relayConfig: RallarDirectorRelayConfig<RallarGameEnvelope<Payload>, RallarGameEnvelope<Payload>, RallarGameEnvelope<Payload>> | undefined;
        const readFreshDirectorStatus = () => {
            throw new Error('Director status is unavailable without a snapshot');
        };
        const readSnapshot = vi.fn(async () => {
            role = nextRole;
            return value;
        });
        const createRelay = ((config: RallarDirectorRelayConfig<RallarGameEnvelope<Payload>, RallarGameEnvelope<Payload>, RallarGameEnvelope<Payload>>) => {
            relayConfig = config;
            return toTestDouble<RallarDirectorRelayHandle<RallarGameEnvelope<Payload>, RallarGameEnvelope<Payload>, RallarGameEnvelope<Payload>>>({
                stop: vi.fn()
            });
        }) as RallarGameRallarFacade['director']['createRelay'];
        const config = toTestDouble<RallarGameMatchConfig<Payload, Payload, Payload, Payload, Payload>>({
            protocol: 'test.game.v1',
            topicId: 'game.topic',
            roomId: 'room-1',
            readSnapshot,
            rallar: toTestDouble<RallarGameRallarFacade>({
                director: toTestDouble<RallarGameRallarFacade['director']>({ createRelay }),
                deadlineAfter: (durationMs) => Date.now() + durationMs,
                session: () => toTestDouble<NonNullable<ReturnType<RallarGameRallarFacade['session']>>>({ sessionId: 'local' }),
                rooms: toTestDouble<RallarGameRallarFacade['rooms']>({
                    state: () =>
                        createGameRoomStateFixture({ applicationId: 'test', workspaceId: 'default', groupId: 'room-1' }, [{
                            principalId: 'local',
                            username: 'local',
                            role,
                            status: 'active',
                            isOwner: false,
                            isOnline: true,
                            sessionIds: ['local'],
                            topicGrants: {}
                        }])
                })
            })
        });
        const runtime = new RallarGameDirectorRelayRuntime(
            toTestDouble<RallarGameDirectorRelayRuntime.Input<Payload, Payload, Payload, Payload, Payload>>({
                config,
                typeIds: {
                    capability: 'capability',
                    intent: 'intent',
                    event: 'event',
                    snapshot: 'snapshot',
                    syncRequest: 'sync-request',
                    heartbeat: 'heartbeat',
                    live: 'live'
                },
                heartbeatTtlMs: 1_000,
                isStopped: () => false,
                readFreshDirectorStatus
            })
        );

        runtime.start();
        const snapshot = await relayConfig?.readSnapshot?.();

        expect(snapshot).toBeUndefined();
    });

    it('omits failure reason from a successful public relay result', async () => {
        const relayResult = { status: 'sent' as const };
        const sendOutput = vi.fn(async () => relayResult);
        const runtime = createPublishingRuntime(sendOutput);
        runtime.start();

        const result = await runtime.publishEvent({ value: 'accepted' });

        expect(result).toMatchObject({
            status: 'sent',
            transport: 'director-relay',
            relay: relayResult
        });
        expect(result).not.toHaveProperty('reason');
        expect(sendOutput).toHaveBeenCalledWith(expect.objectContaining({ kind: 'event' }), undefined);
    });

    it('passes a logical receipt request through to the relay output', async () => {
        const sendOutput = vi.fn(async () => ({ status: 'sent' as const }));
        const runtime = createPublishingRuntime(sendOutput);
        runtime.start();

        await runtime.publishEvent({ value: 'ended' }, { ack: 'all-logical-recipients' });

        expect(sendOutput).toHaveBeenCalledWith(
            expect.objectContaining({ kind: 'event', payload: { value: 'ended' } }),
            { ack: 'all-logical-recipients' }
        );
    });

    it.each(
        [
            { reason: 'channel-wait-cap', outcome: 'asks the director for one sync', syncRequests: [{ reason: 'event-order-gap' }] },
            { reason: 'held-message-expired', outcome: 'asks the director for one sync', syncRequests: [{ reason: 'event-order-gap' }] },
            { reason: 'ended-at-sender', outcome: 'asks for no sync', syncRequests: [] }
        ] as const
    )('$outcome on an event order gap of reason $reason', async ({ reason, syncRequests }) => {
        const requested: RallarGameEnvelope<object>[] = [];
        const onOutputGap = startGapRuntime(async (envelope) => {
            requested.push(envelope);
            return { status: 'sent' };
        });

        await onOutputGap(toOutputGap(reason));

        expect(requested).toEqual(syncRequests.map((payload) => expect.objectContaining({ kind: 'sync-request', payload })));
    });

    it.each(
        [
            {
                scenario: 'returns the relay\'s refusal when the match reads a snapshot',
                readsSnapshot: true,
                answer: { status: 'stale-director', reason: 'The appointed director is stale or inactive.' },
                effects: ['sync-request', 'relay-sync-request'],
                expected: { status: 'no-director', transport: 'director-relay', reason: 'The appointed director is stale or inactive.' }
            },
            {
                scenario: 'answers sent locally when the relay joined the window',
                readsSnapshot: true,
                answer: { status: 'sent' },
                effects: ['sync-request', 'relay-sync-request'],
                expected: { status: 'sent', transport: 'local' }
            },
            {
                scenario: 'answers sent locally once the handler ran when the match reads no snapshot',
                readsSnapshot: false,
                answer: { status: 'stale-director', reason: 'The appointed director is stale or inactive.' },
                effects: ['sync-request'],
                expected: { status: 'sent', transport: 'local' }
            }
        ] as const
    )('on the director\'s own page $scenario', async ({ readsSnapshot, answer, effects, expected }) => {
        const director = startDirectorRuntime(readsSnapshot, answer);

        const result = await director.runtime.requestSync({ reason: 'own-page' });

        expect(result).toMatchObject(expected);
        expect(director.effects).toEqual(effects);
    });

    it('returns from an event order gap without waiting for the director to confirm the sync request', async () => {
        const requested: RallarGameEnvelope<object>[] = [];
        const onOutputGap = startGapRuntime((envelope) => {
            requested.push(envelope);
            return new Promise(() => {});
        });

        const outcome = await Promise.race([
            Promise.resolve(onOutputGap(toOutputGap('channel-wait-cap'))).then(() => 'returned'),
            new Promise((resolve) => setTimeout(() => resolve('waiting'), 0))
        ]);

        expect(outcome).toBe('returned');
        expect(requested).toEqual([expect.objectContaining({ kind: 'sync-request' })]);
    });

    it.each(
        [
            {
                failure: 'throws',
                matchId: 'match-7',
                requestSync: () => {
                    throw new Error('No admitted room presence.');
                },
                expected: 'Failed to request a sync for Rallar Game match match-7 (test.game.v1) in room room-1 after event order gap channel-wait-cap:'
            },
            {
                failure: 'rejects',
                matchId: 'match-7',
                requestSync: () => Promise.reject(new Error('No admitted room presence.')),
                expected: 'Failed to request a sync for Rallar Game match match-7 (test.game.v1) in room room-1 after event order gap channel-wait-cap:'
            },
            {
                failure: 'rejects with no match id',
                matchId: undefined,
                requestSync: () => Promise.reject(new Error('No admitted room presence.')),
                expected: 'Failed to request a sync for Rallar Game match (no match id) (test.game.v1) in room room-1 after event order gap channel-wait-cap:'
            }
        ] as const
    )('logs a sync request that $failure on an event order gap once and returns normally', async ({ matchId, requestSync, expected }) => {
        const logged: LoggedError[] = [];
        const consoleError = vi.spyOn(console, 'error').mockImplementation((message: string, error: Error) => {
            logged.push({ message, error });
        });
        const onOutputGap = startGapRuntime(requestSync, matchId);

        try {
            await expect(Promise.resolve(onOutputGap(toOutputGap('channel-wait-cap')))).resolves.toBeUndefined();
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(logged).toEqual([{
                message: expected,
                error: expect.objectContaining({ message: 'No admitted room presence.' })
            }]);
        }
        finally {
            consoleError.mockRestore();
        }
    });
});

/** The relay's sync request as the match sends it: one sync-request envelope. */
type SyncRequestDouble = (envelope: RallarGameEnvelope<object>) => Promise<RallarDirectorRelaySendResult>;

/** What the runtime logged with `console.error`. */
interface LoggedError {
    readonly message: string;
    readonly error: Error;
}

/** A started director runtime whose relay answers the director's own sync request with `answer`. */
function startDirectorRuntime(readsSnapshot: boolean, answer: RallarDirectorRelaySendResult) {
    const effects: string[] = [];
    const runtime = createPublishingRuntime(vi.fn(), {
        isDirector: true,
        readsSnapshot,
        routed: effects,
        relay: {
            requestSync: (async () => {
                effects.push('relay-sync-request');
                return answer;
            }) as PayloadRelayHandle['requestSync']
        },
        recordConfig: () => {}
    });
    runtime.start();
    return { runtime, effects };
}

/** A started client runtime's gap callback, whose relay answers a sync request with `requestSync`. */
function startGapRuntime(requestSync: SyncRequestDouble, matchId?: string): NonNullable<PayloadRelayConfig['onOutputGap']> {
    let relayConfig: PayloadRelayConfig | undefined;
    const runtime = createPublishingRuntime(vi.fn(), {
        isDirector: false,
        matchId,
        relay: { requestSync: requestSync as PayloadRelayHandle['requestSync'] },
        recordConfig: (config) => {
            relayConfig = config;
        }
    });
    runtime.start();
    const onOutputGap = relayConfig?.onOutputGap;
    if (!onOutputGap) {
        throw new Error('The match takes the relay\'s output gaps.');
    }
    return onOutputGap;
}

type PayloadRelayHandle = RallarDirectorRelayHandle<RallarGameEnvelope<Payload>, RallarGameEnvelope<Payload>, RallarGameEnvelope<Payload>>;
type PayloadRelayConfig = RallarDirectorRelayConfig<RallarGameEnvelope<Payload>, RallarGameEnvelope<Payload>, RallarGameEnvelope<Payload>>;

interface PublishingRuntimeOptions {
    readonly isDirector: boolean;
    readonly matchId?: string;
    /** Whether the match config has a `readSnapshot`. */
    readonly readsSnapshot?: boolean;
    /** The kinds the match routed to its own handlers, in order. */
    readonly routed?: string[];
    readonly relay: Partial<PayloadRelayHandle>;
    recordConfig(config: PayloadRelayConfig): void;
}

function createPublishingRuntime(
    sendOutput: PayloadRelayHandle['sendOutput'],
    options: PublishingRuntimeOptions = { isDirector: true, relay: {}, recordConfig: () => {} }
): RallarGameDirectorRelayRuntime<Payload, Payload, Payload, Payload, Payload> {
    const createRelay = ((relayConfig: PayloadRelayConfig) => {
        options.recordConfig(relayConfig);
        return toTestDouble<PayloadRelayHandle>({ sendOutput, stop: vi.fn(), ...options.relay });
    }) as RallarGameRallarFacade['director']['createRelay'];
    const config = toTestDouble<RallarGameMatchConfig<Payload, Payload, Payload, Payload, Payload>>({
        protocol: 'test.game.v1',
        matchId: options.matchId,
        topicId: 'game.topic',
        readSnapshot: options.readsSnapshot ? async () => ({ value: 'snapshot' }) : undefined,
        rallar: toTestDouble<RallarGameRallarFacade>({
            director: toTestDouble<RallarGameRallarFacade['director']>({
                createRelay
            })
        })
    });
    return new RallarGameDirectorRelayRuntime(
        toTestDouble<RallarGameDirectorRelayRuntime.Input<Payload, Payload, Payload, Payload, Payload>>({
            config,
            typeIds: {
                capability: 'capability',
                intent: 'intent',
                event: 'event',
                snapshot: 'snapshot',
                syncRequest: 'sync-request',
                heartbeat: 'heartbeat',
                live: 'live'
            },
            heartbeatTtlMs: 1_000,
            isStopped: () => false,
            readFreshDirectorStatus: () =>
                toTestDouble<ReturnType<RallarGameDirectorRelayRuntime.Input<Payload, Payload, Payload, Payload, Payload>['readFreshDirectorStatus']>>({
                    isDirector: options.isDirector,
                    appointment: {
                        version: 1,
                        mode: 'appointed-spa',
                        sessionId: 'director-session',
                        principalId: 'director-principal',
                        epoch: 2,
                        appointedAtEpochMs: 1,
                        heartbeatTtlMs: 1_000
                    }
                }),
            createEnvelope: (kind, payload, options) => ({
                protocol: 'test.game.v1',
                kind,
                roomRef: { applicationId: 'test', workspaceId: 'default', groupId: 'room-1' },
                senderId: 'director-1',
                senderGenerationId: 'generation-director-1',
                seq: 1,
                sentAtEpochMs: 1,
                directorEpoch: options.directorEpoch,
                payload
            }),
            syncRequested: () => {},
            routeEnvelope: async (_envelope, kind) => {
                options.routed?.push(kind);
            }
        })
    );
}

function toOutputGap(reason: RallarMessageOrderGapReason): RallarMessageOrderGap {
    return {
        topicId: 'game.topic',
        typeId: 'event',
        senderId: 'director-session',
        roomRef: { applicationId: 'test', workspaceId: 'default', groupId: 'room-1' },
        stream: 'director-stream',
        fromPosition: 2,
        toPosition: 2,
        reason
    };
}

function toTestDouble<T>(members: Partial<T>): T {
    return members as T;
}
