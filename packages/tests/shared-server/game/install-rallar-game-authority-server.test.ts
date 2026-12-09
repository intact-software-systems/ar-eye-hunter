import {
    installRallarGameAuthorityServer,
    type RallarGameAuthorityServerRallarFacade,
    type RallarGameAuthorityServerWsFacade
} from '@shared-server/game/install-rallar-game-authority-server.ts';
// dprint-ignore
import {
    decodeJsonWireValue,
    type JsonWireObject,
    type JsonWireValue
} from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import type {
    RallarServerWsMessage,
    RallarServerWsMessageContext,
    RallarServerWsPayload,
    RallarServerWsPublishInputDto,
    RallarServerWsPublishResult,
    RallarServerWsTopicMetadata,
    RallarServerWsValidator
} from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RallarServerWsSelector } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import {
    createRallarGameAuthorityEnvelope,
    decodeRallarGameAuthorityEnvelope,
    type RallarGameAuthorityEnvelope,
    type RallarGameAuthorityRef
} from '@shared/rallar-game/mod.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';
// dprint-ignore
import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

interface Command {
    readonly action: string;
}

interface Snapshot {
    readonly tick: number;
}

interface Event {
    readonly kind: string;
}

interface CreateTestAuthorityEnvelopeInputDto<TPayload extends JsonWireValue> {
    readonly kind: RallarGameAuthorityEnvelope<TPayload>['kind'];
    readonly senderId: string;
    readonly payload: TPayload;
    readonly seq: number;
}

const roomRef: GroupRef = {
    applicationId: 'app-1',
    workspaceId: 'workspace-1',
    groupId: 'room-1'
};

const authority: RallarGameAuthorityRef = {
    kind: 'server',
    id: 'server-1',
    epoch: 1
};

function nowEpochMs(): number {
    return 1_000;
}

describe('Rallar Game Authority server installer', () => {
    it('defines command and sync-request topics with no fanout', async () => {
        const fake = createFakeServerRallar();

        installRallarGameAuthorityServer<Command, Snapshot, Event>({
            rallar: fake.rallar,
            protocol: 'test.authority.v1',
            topicId: 'game.authority',
            authority,
            decodeCommand,
            nowEpochMs,
            decideCommand: async () => ({ status: 'accepted' })
        });

        expect(fake.definitions).toMatchObject([
            {
                topicId: 'game.authority',
                typeId: 'game.authority.command.v1',
                scope: 'room',
                fanout: 'none'
            },
            {
                topicId: 'game.authority',
                typeId: 'game.authority.sync-request.v1',
                scope: 'room',
                fanout: 'none'
            }
        ]);

        const commandDefinition = fake.definition('game.authority.command.v1');
        expect(
            await commandDefinition.validate?.(
                toWireValue(envelope({ kind: 'command', senderId: 'peer-a', payload: { action: 'move' }, seq: 1 })),
                fake.context('peer-a')
            )
        ).toBe(true);
        expect(
            await commandDefinition.validate?.(
                toWireValue({
                    ...envelope({ kind: 'command', senderId: 'peer-a', payload: { action: 'move' }, seq: 1 }),
                    senderId: 'peer-b'
                }),
                fake.context('peer-a')
            )
        ).toBe(false);
    });

    it('refuses a command frame without a payload at the wire validator', async () => {
        const fake = createFakeServerRallar();
        installRallarGameAuthorityServer<Command, Snapshot, Event>({
            rallar: fake.rallar,
            protocol: 'test.authority.v1',
            topicId: 'game.authority',
            authority,
            decodeCommand,
            nowEpochMs,
            decideCommand: async () => ({ status: 'accepted' })
        });

        expect(
            await fake.definition('game.authority.command.v1').validate?.(
                toWireValue({
                    protocol: 'test.authority.v1',
                    kind: 'command',
                    roomId: 'room-1',
                    senderId: 'peer-a',
                    seq: 1,
                    sentAtEpochMs: 1_001,
                    authority
                }),
                fake.context('peer-a')
            )
        ).toBe(false);
    });

    it('rejects invalid command envelopes before decideCommand runs', async () => {
        const fake = createFakeServerRallar();
        let commandDecided = false;
        installRallarGameAuthorityServer<Command, Snapshot, Event>({
            rallar: fake.rallar,
            protocol: 'test.authority.v1',
            topicId: 'game.authority',
            authority,
            decodeCommand,
            nowEpochMs,
            decideCommand: async () => {
                commandDecided = true;
                return { status: 'accepted' as const };
            }
        });

        await fake.emit(
            'game.authority.command.v1',
            'peer-a',
            {
                ...envelope({ kind: 'command', senderId: 'peer-a', payload: { action: 'move' }, seq: 1 }),
                protocol: 'wrong.protocol'
            }
        );

        expect(commandDecided).toBe(false);
        expect(fake.published).toHaveLength(0);
    });

    it.each([
        ['missing', { roomId: 'room-1' }],
        ['different room', { roomId: 'room-1', roomRef: { ...roomRef, groupId: 'room-2' } }]
    ])('rejects command work when authorized room scope is %s', async (_, roomContext) => {
        const fake = createFakeServerRallar(roomContext);
        const decidedCommands: Command[] = [];
        installRallarGameAuthorityServer<Command, Snapshot, Event>({
            rallar: fake.rallar,
            protocol: 'test.authority.v1',
            topicId: 'game.authority',
            authority,
            decodeCommand,
            nowEpochMs,
            decideCommand: async ({ command }) => {
                decidedCommands.push(command);
                return { status: 'accepted', snapshot: { tick: 1 } };
            }
        });

        await fake.emit(
            'game.authority.command.v1',
            'peer-a',
            envelope({ kind: 'command', senderId: 'peer-a', payload: { action: 'move' }, seq: 1 })
        );

        expect(decidedCommands).toEqual([]);
        expect(fake.published).toEqual([]);
    });

    it.each([
        ['missing', { roomId: 'room-1' }],
        ['different room', { roomId: 'room-1', roomRef: { ...roomRef, groupId: 'room-2' } }]
    ])('rejects sync work when authorized room scope is %s', async (_, roomContext) => {
        const fake = createFakeServerRallar(roomContext);
        const snapshotReads: string[] = [];
        installRallarGameAuthorityServer<Command, Snapshot, Event>({
            rallar: fake.rallar,
            protocol: 'test.authority.v1',
            topicId: 'game.authority',
            authority,
            decodeCommand,
            nowEpochMs,
            decideCommand: async () => ({ status: 'accepted' }),
            readSnapshot: async ({ roomId }) => {
                snapshotReads.push(roomId);
                return { tick: 2 };
            }
        });

        await fake.emit(
            'game.authority.sync-request.v1',
            'peer-a',
            envelope({ kind: 'sync-request', senderId: 'peer-a', payload: { reason: 'join' }, seq: 1 })
        );

        expect(snapshotReads).toEqual([]);
        expect(fake.published).toEqual([]);
    });

    it('passes the decoded command to decideCommand', async () => {
        const fake = createFakeServerRallar();
        const decidedCommands: Command[] = [];
        installRallarGameAuthorityServer<Command, Snapshot, Event>({
            rallar: fake.rallar,
            protocol: 'test.authority.v1',
            topicId: 'game.authority',
            authority,
            decodeCommand,
            nowEpochMs,
            decideCommand: async ({ command }) => {
                decidedCommands.push(command);
                return { status: 'accepted' as const };
            }
        });

        await fake.emit(
            'game.authority.command.v1',
            'peer-a',
            envelope({ kind: 'command', senderId: 'peer-a', payload: { action: ' MOVE ' }, seq: 1 })
        );

        expect(decidedCommands).toEqual([{ action: 'move' }]);
    });

    it('does not consume command sequence authority for malformed payloads', async () => {
        const fake = createFakeServerRallar();
        const decidedCommands: Command[] = [];
        installRallarGameAuthorityServer<Command, Snapshot, Event>({
            rallar: fake.rallar,
            protocol: 'test.authority.v1',
            topicId: 'game.authority',
            authority,
            decodeCommand,
            nowEpochMs,
            decideCommand: async ({ command }) => {
                decidedCommands.push(command);
                return { status: 'accepted' as const };
            }
        });

        await fake.emit(
            'game.authority.command.v1',
            'peer-a',
            envelope({ kind: 'command', senderId: 'peer-a', payload: { action: 42 }, seq: 1 })
        );
        await fake.emit(
            'game.authority.command.v1',
            'peer-a',
            envelope({ kind: 'command', senderId: 'peer-a', payload: { action: 'move' }, seq: 1 })
        );

        expect(decidedCommands).toEqual([{ action: 'move' }]);
    });

    it('calls decideCommand and publishes snapshots and events for accepted commands', async () => {
        const fake = createFakeServerRallar();
        const decideCommand = vi.fn(async () => ({
            status: 'accepted' as const,
            snapshot: { tick: 7 },
            events: [{ kind: 'cash-picked' }, { kind: 'score-changed' }]
        }));
        const server = installRallarGameAuthorityServer<Command, Snapshot, Event>({
            rallar: fake.rallar,
            protocol: 'test.authority.v1',
            topicId: 'game.authority',
            authority,
            decodeCommand,
            nowEpochMs,
            decideCommand
        });

        await fake.emit(
            'game.authority.command.v1',
            'peer-a',
            envelope({ kind: 'command', senderId: 'peer-a', payload: { action: 'move' }, seq: 1 })
        );

        expect(decideCommand).toHaveBeenCalledWith(
            expect.objectContaining({
                command: { action: 'move' },
                roomId: 'room-1',
                senderId: 'peer-a'
            })
        );
        expect(fake.published.map((entry) => parseEnvelope(entry.message).kind))
            .toEqual(['command-result', 'snapshot', 'event', 'event']);
        expect(parseEnvelope(fake.published[0].message).payload).toEqual({
            commandSeq: 1,
            status: 'accepted'
        });
        expect(parseEnvelope(fake.published[1].message).payload).toEqual({
            tick: 7
        });
        expect(fake.published[0].message.targets).toEqual({
            mode: 'unicast',
            toPeerId: 'peer-a'
        });
        expect(fake.published[0].scope).toEqual({ applicationId: roomRef.applicationId, workspaceId: roomRef.workspaceId });
        expect(fake.published[1].scope).toBeUndefined();
        expect(fake.published[1].message.targets).toMatchObject({
            mode: 'broadcast',
            scope: 'room',
            groupRef: roomRef
        });
        expect(server.status()).toMatchObject({
            decidedCommandCount: 1,
            rejectedCommandCount: 0,
            publishedSnapshotCount: 1,
            publishedEventCount: 2
        });
    });

    it('publishes the rejection reason for rejected commands', async () => {
        const fake = createFakeServerRallar();
        installRallarGameAuthorityServer<Command, Snapshot, Event>({
            rallar: fake.rallar,
            protocol: 'test.authority.v1',
            topicId: 'game.authority',
            authority,
            decodeCommand,
            nowEpochMs,
            decideCommand: async () => ({
                status: 'rejected',
                reason: 'illegal-command'
            })
        });

        await fake.emit(
            'game.authority.command.v1',
            'peer-a',
            envelope({ kind: 'command', senderId: 'peer-a', payload: { action: 'cheat' }, seq: 1 })
        );

        expect(fake.published).toHaveLength(1);
        expect(parseEnvelope(fake.published[0].message)).toMatchObject({
            kind: 'command-result',
            payload: {
                commandSeq: 1,
                status: 'rejected',
                reason: 'illegal-command'
            }
        });
    });

    it('unicasts readSnapshot result to sync-request sender', async () => {
        const fake = createFakeServerRallar();
        const readSnapshot = vi.fn(async () => ({ tick: 42 }));
        installRallarGameAuthorityServer<Command, Snapshot, Event>({
            rallar: fake.rallar,
            protocol: 'test.authority.v1',
            topicId: 'game.authority',
            authority,
            decodeCommand,
            nowEpochMs,
            decideCommand: async () => ({ status: 'accepted' }),
            readSnapshot
        });

        await fake.emit(
            'game.authority.sync-request.v1',
            'peer-a',
            envelope({ kind: 'sync-request', senderId: 'peer-a', payload: { reason: 'late-join' }, seq: 1 })
        );

        expect(readSnapshot).toHaveBeenCalledWith(
            expect.objectContaining({
                payload: { reason: 'late-join' },
                roomId: 'room-1',
                senderId: 'peer-a'
            })
        );
        expect(fake.published).toHaveLength(1);
        expect(parseEnvelope(fake.published[0].message)).toMatchObject({
            kind: 'snapshot',
            payload: { tick: 42 }
        });
        expect(fake.published[0].message.targets).toEqual({
            mode: 'unicast',
            toPeerId: 'peer-a'
        });
    });

    it('publishes snapshots from one named publication input', async () => {
        const fake = createFakeServerRallar();
        const server = installRallarGameAuthorityServer<Command, Snapshot, Event>({
            rallar: fake.rallar,
            protocol: 'test.authority.v1',
            topicId: 'game.authority',
            authority,
            decodeCommand,
            nowEpochMs,
            decideCommand: async () => ({ status: 'accepted' })
        });

        await server.publishSnapshot({
            roomId: 'room-1',
            snapshot: { tick: 73 },
            roomRef,
            toPeerId: 'peer-b'
        });

        expect(parseEnvelope(fake.published[0].message)).toMatchObject({
            kind: 'snapshot',
            roomId: 'room-1',
            payload: { tick: 73 }
        });
        expect(fake.published[0].message.targets).toEqual({
            mode: 'unicast',
            toPeerId: 'peer-b'
        });
    });

    it('refuses snapshot and event publication when the full room reference names a different room', async () => {
        const fake = createFakeServerRallar();
        const server = installRallarGameAuthorityServer<Command, Snapshot, Event>({
            rallar: fake.rallar,
            protocol: 'test.authority.v1',
            topicId: 'game.authority',
            authority,
            decodeCommand,
            nowEpochMs,
            decideCommand: async () => ({ status: 'accepted' })
        });

        const snapshotResult = await server.publishSnapshot({
            roomId: 'room-2',
            roomRef,
            snapshot: { tick: 73 },
            toPeerId: 'peer-b'
        });
        const eventResult = await server.publishEvent({
            roomId: 'room-2',
            roomRef,
            event: { kind: 'wrong-room' }
        });

        expect(snapshotResult).toMatchObject({ status: 'failed', reason: 'room-ref-mismatch' });
        expect(eventResult).toMatchObject({ status: 'failed', reason: 'room-ref-mismatch' });
        expect(fake.published).toEqual([]);
    });

    it.each(
        [
            { routerStatus: 'sent-live', gameStatus: 'sent', count: 1, routerReason: undefined, gameReason: undefined },
            { routerStatus: 'cluster-published', gameStatus: 'sent', count: 1, routerReason: undefined, gameReason: undefined },
            { routerStatus: 'queued-outbox', gameStatus: 'sent', count: 1, routerReason: undefined, gameReason: undefined },
            { routerStatus: 'none', gameStatus: 'skipped', count: 0, routerReason: undefined, gameReason: 'none' },
            { routerStatus: 'no-recipients', gameStatus: 'skipped', count: 0, routerReason: undefined, gameReason: 'no-recipients' },
            { routerStatus: 'skipped', gameStatus: 'skipped', count: 0, routerReason: 'policy-denied', gameReason: 'policy-denied' },
            { routerStatus: 'duplicate', gameStatus: 'skipped', count: 0, routerReason: undefined, gameReason: 'duplicate' },
            { routerStatus: 'superseded', gameStatus: 'skipped', count: 0, routerReason: undefined, gameReason: 'superseded' },
            { routerStatus: 'expired', gameStatus: 'skipped', count: 0, routerReason: undefined, gameReason: 'expired' },
            { routerStatus: 'partial-failure', gameStatus: 'partial', count: 0, routerReason: 'one-send-failed', gameReason: 'one-send-failed' },
            { routerStatus: 'no-route', gameStatus: 'failed', count: 0, routerReason: undefined, gameReason: 'no-route' },
            { routerStatus: 'rate-limited', gameStatus: 'failed', count: 0, routerReason: undefined, gameReason: 'rate-limited' },
            { routerStatus: 'circuit-open', gameStatus: 'failed', count: 0, routerReason: undefined, gameReason: 'circuit-open' },
            { routerStatus: 'failed', gameStatus: 'failed', count: 0, routerReason: 'transport-broken', gameReason: 'transport-broken' }
        ] as const
    )('reports $routerStatus as $gameStatus without inflating publication counts', async ({
        routerStatus,
        gameStatus,
        count,
        routerReason,
        gameReason
    }) => {
        const fake = createFakeServerRallar();
        const server = installRallarGameAuthorityServer<Command, Snapshot, Event>({
            rallar: fake.rallar,
            protocol: 'test.authority.v1',
            topicId: 'game.authority',
            authority,
            decodeCommand,
            nowEpochMs,
            decideCommand: async () => ({ status: 'accepted' })
        });
        vi.spyOn(fake.ws, 'publish').mockImplementation(async ({ message, fanout }) => ({
            fanout: fanout ?? 'live-only',
            status: routerStatus,
            message,
            reason: routerReason,
            entries: []
        }));

        const snapshotResult = await server.publishSnapshot({
            roomId: 'room-1',
            roomRef,
            snapshot: { tick: 73 }
        });
        const eventResult = await server.publishEvent({
            roomId: 'room-1',
            roomRef,
            event: { kind: 'publication-result' }
        });

        expect(snapshotResult).toMatchObject({ status: gameStatus, reason: gameReason });
        expect(eventResult).toMatchObject({ status: gameStatus, reason: gameReason });
        expect(snapshotResult.raw).toMatchObject({ status: routerStatus, reason: routerReason });
        expect(eventResult.raw).toMatchObject({ status: routerStatus, reason: routerReason });
        expect(server.status()).toMatchObject({
            publishedSnapshotCount: count,
            publishedEventCount: count
        });
    });

    it('publishes events from one named publication input', async () => {
        const fake = createFakeServerRallar();
        const server = installRallarGameAuthorityServer<Command, Snapshot, Event>({
            rallar: fake.rallar,
            protocol: 'test.authority.v1',
            topicId: 'game.authority',
            authority,
            decodeCommand,
            nowEpochMs,
            decideCommand: async () => ({ status: 'accepted' })
        });

        await server.publishEvent({
            roomId: 'room-1',
            event: { kind: 'treasure-found' },
            roomRef
        });

        expect(parseEnvelope(fake.published[0].message)).toMatchObject({
            kind: 'event',
            roomId: 'room-1',
            payload: { kind: 'treasure-found' }
        });
        expect(fake.published[0].message.targets).toMatchObject({
            mode: 'broadcast',
            scope: 'room',
            groupRef: roomRef
        });
    });

    it('timestamps published envelopes with the configured protocol clock', async () => {
        const fake = createFakeServerRallar();
        const server = installRallarGameAuthorityServer<Command, Snapshot, Event>({
            rallar: fake.rallar,
            protocol: 'test.authority.v1',
            topicId: 'game.authority',
            authority,
            decodeCommand,
            nowEpochMs: () => 7_350,
            decideCommand: async () => ({ status: 'accepted' })
        });

        await server.publishEvent({
            roomId: 'room-1',
            event: { kind: 'clock-proof' },
            roomRef
        });

        expect(parseEnvelope(fake.published[0].message).sentAtEpochMs).toBe(7_350);
    });

    it('unsubscribes handlers and decides no later command on stop', async () => {
        const fake = createFakeServerRallar();
        let commandDecided = false;
        const server = installRallarGameAuthorityServer<Command, Snapshot, Event>({
            rallar: fake.rallar,
            protocol: 'test.authority.v1',
            topicId: 'game.authority',
            authority,
            decodeCommand,
            nowEpochMs,
            decideCommand: async () => {
                commandDecided = true;
                return { status: 'accepted' as const };
            }
        });

        server.stop();
        await fake.emit(
            'game.authority.command.v1',
            'peer-a',
            envelope({ kind: 'command', senderId: 'peer-a', payload: { action: 'late' }, seq: 1 })
        );

        expect(commandDecided).toBe(false);
        expect(fake.handlers).toHaveLength(0);
        expect(server.status().stopped).toBe(true);
    });
});

function envelope<TPayload extends JsonWireValue>(
    input: CreateTestAuthorityEnvelopeInputDto<TPayload>
): RallarGameAuthorityEnvelope<TPayload> {
    return createRallarGameAuthorityEnvelope({
        protocol: 'test.authority.v1',
        kind: input.kind,
        roomId: 'room-1',
        senderId: input.senderId,
        seq: input.seq,
        sentAtEpochMs: 1_000 + input.seq,
        authority,
        payload: input.payload
    });
}

function decodeCommand(value: JsonWireValue): Command {
    if (!isJsonWireObject(value) || typeof value.action !== 'string') {
        throw new Error('Game command action must be a string');
    }

    return { action: value.action.trim().toLowerCase() };
}

function isJsonWireObject(value: JsonWireValue): value is JsonWireObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function createFakeServerRallar(
    roomContext: Readonly<{ roomId: string; roomRef?: GroupRef; }> = { roomId: 'room-1', roomRef }
) {
    const definitions: StoredTopicDefinition[] = [];
    const handlers: HandlerSubscription[] = [];
    const published: RallarServerWsPublishInputDto[] = [];
    const ws = createFakeGameAuthorityWebSocket({
        definitions,
        handlers,
        published
    });
    const rallar: RallarGameAuthorityServerRallarFacade = { ws };

    return {
        definitions,
        handlers,
        published,
        ws,
        rallar,
        definition: (typeId: string) => readStoredTopicDefinition(definitions, typeId),
        context: (senderId: string) => createMessageContext(definitions, senderId, roomContext),
        emit<TPayload extends JsonWireValue>(
            typeId: string,
            senderId: string,
            envelopePayload: RallarGameAuthorityEnvelope<TPayload>
        ): Promise<void> {
            return emitFakeGameAuthorityMessage({
                definitions,
                handlers,
                typeId,
                senderId,
                envelopePayload,
                roomContext
            });
        }
    };
}

interface CreateFakeGameAuthorityWebSocketInput {
    readonly definitions: StoredTopicDefinition[];
    readonly handlers: HandlerSubscription[];
    readonly published: RallarServerWsPublishInputDto[];
}

function createFakeGameAuthorityWebSocket(
    input: CreateFakeGameAuthorityWebSocketInput
): RallarGameAuthorityServerWsFacade {
    return {
        defineTopic(definition) {
            input.definitions.push({
                topicId: definition.topicId,
                typeId: definition.typeId,
                scope: definition.scope,
                participation: 'members',
                maxPayloadBytes: definition.maxPayloadBytes,
                fanout: definition.fanout,
                validate: definition.validate
            });
        },
        on<T extends RallarServerWsPayload>(
            selector: RallarServerWsSelector,
            listener: (
                message: RallarServerWsMessage<T>,
                context: RallarServerWsMessageContext
            ) => void | Promise<void>
        ) {
            const subscription: HandlerSubscription = {
                selector,
                invoke(message, context) {
                    return listener(
                        { ...message, payload: message.payload as T },
                        context
                    );
                }
            };
            input.handlers.push(subscription);
            return () => {
                remove(input.handlers, subscription);
                return true;
            };
        },
        async publish(
            publication: RallarServerWsPublishInputDto
        ): Promise<RallarServerWsPublishResult> {
            input.published.push(publication);
            const { message, fanout } = publication;
            return {
                fanout: fanout ?? 'live-only',
                status: 'sent-live' as const,
                message,
                sentCount: 1,
                recipientCount: 1,
                failedCount: 0,
                entries: []
            };
        }
    };
}

function readStoredTopicDefinition(
    definitions: readonly StoredTopicDefinition[],
    typeId: string
): StoredTopicDefinition {
    const definition = definitions.find((candidate) => candidate.typeId === typeId);
    if (!definition) {
        throw new Error(`Missing definition for ${typeId}`);
    }
    return definition;
}

function createMessageContext(
    definitions: readonly StoredTopicDefinition[],
    senderId: string,
    roomContext: Readonly<{ roomId: string; roomRef?: GroupRef; }>
): RallarServerWsMessageContext {
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        readAuthenticatedConnectionScope: () => undefined,
        name: 'authority-test',
        socket: new JsonWebSocketServer(),
        outbox: new InMemoryQueueBox()
    });
    onTestFinished(() => service.dispose());
    return {
        service,
        definition: definitions[0],
        roomId: roomContext.roomId,
        roomRef: roomContext.roomRef,
        senderId,
        authenticatedScope: { applicationId: roomRef.applicationId, workspaceId: roomRef.workspaceId },
        proxy: {
            toTargets: unexpectedProxyCall,
            toPeer: unexpectedProxyCall,
            toRoom: unexpectedProxyCall,
            toAll: unexpectedProxyCall
        }
    };
}

function unexpectedProxyCall(): never {
    throw new Error('Game authority publishes through its WS port, not its inbound proxy');
}

interface EmitFakeGameAuthorityMessageInput<TPayload extends JsonWireValue> {
    readonly definitions: readonly StoredTopicDefinition[];
    readonly handlers: readonly HandlerSubscription[];
    readonly typeId: string;
    readonly senderId: string;
    readonly envelopePayload: RallarGameAuthorityEnvelope<TPayload>;
    readonly roomContext: Readonly<{ roomId: string; roomRef?: GroupRef; }>;
}

async function emitFakeGameAuthorityMessage<TPayload extends JsonWireValue>(
    input: EmitFakeGameAuthorityMessageInput<TPayload>
): Promise<void> {
    const messageContext = createMessageContext(input.definitions, input.senderId, input.roomContext);
    const wireValue = toWireValue(input.envelopePayload);
    const topicDefinition = readStoredTopicDefinition(input.definitions, input.typeId);
    if (
        topicDefinition.validate !== undefined &&
        !await topicDefinition.validate(wireValue, messageContext)
    ) {
        return;
    }

    const message: RallarServerWsMessage<JsonWireValue> = {
        payload: wireValue,
        raw: toTestALMessage(input.typeId, wireValue),
        receivedAtEpochMs: 2_000
    };
    await Promise.all(
        input.handlers
            .filter((subscription) =>
                subscription.selector.topicId === 'game.authority' &&
                subscription.selector.typeId === input.typeId
            )
            .map((subscription) => subscription.invoke(message, messageContext))
    );
}

type StoredTopicDefinition = RallarServerWsTopicMetadata & Readonly<{ validate?: RallarServerWsValidator; }>;

interface HandlerSubscription {
    readonly selector: RallarServerWsSelector;
    invoke(
        message: RallarServerWsMessage<JsonWireValue>,
        context: RallarServerWsMessageContext
    ): void | Promise<void>;
}

function parseEnvelope(message: ALMessage): RallarGameAuthorityEnvelope<JsonWireValue> {
    const value = decodeJsonWireValue(
        JSON.parse(message.payload.resource),
        'Published game authority envelope'
    );
    return decodeRallarGameAuthorityEnvelope(value, 'test.authority.v1').fold(
        (issue) => {
            throw new Error(`Published game authority envelope is malformed: ${issue}`);
        },
        (decoded) => decoded as RallarGameAuthorityEnvelope<JsonWireValue>
    );
}

function toWireValue(value: JsonWireValue | object): JsonWireValue {
    return decodeJsonWireValue(value, 'Game authority test wire value');
}

function toTestALMessage(typeId: string, payload: JsonWireValue): ALMessage {
    return {
        id: {
            v: 4,
            msgId: `test-${typeId}`,
            ts: 1_000,
            senderId: 'peer-a',
            traceId: 'trace-install-rallar-game-authority-server'
        },
        route: {
            topicId: 'game.authority',
            contextId: 'room-1',
            resourceId: `room-1:${typeId}`
        },
        payload: {
            typeId,
            contentType: 'application/json',
            resource: JSON.stringify(payload)
        }
    };
}

function remove<T>(values: T[], value: T): void {
    const index = values.indexOf(value);
    if (index >= 0) {
        values.splice(index, 1);
    }
}
