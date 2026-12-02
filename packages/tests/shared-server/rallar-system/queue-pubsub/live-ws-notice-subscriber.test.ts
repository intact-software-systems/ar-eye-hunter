import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { installLiveWsNoticeSubscriber } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice-subscriber.ts';
import { encodeLiveWsNotice, type LiveWsNotice, type LiveWsNoticeTransport } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALInboundStoredPlanningRead } from '@shared/alm/inbound/al-inbound-admission-store.ts';

const deadline = 1_800_000_000_000;
const scope = { applicationId: 'app', workspaceId: 'workspace' };
const groupRef = { ...scope, groupId: 'room' };

function roomMessage(resource = '{}'): ALMessage {
    return {
        id: { v: 4, msgId: 'message-1', ts: 1, senderId: 'sender', traceId: 'trace-live-ws-notice-subscriber' },
        route: { topicId: 'room.match', resourceId: 'room', contextId: 'room' },
        targets: { mode: 'multicast', groupRef },
        constraints: { expiresAtMs: deadline },
        payload: { typeId: 'room.match', resource }
    };
}

function roomNotice(recipientSessionIds: readonly string[] = ['remote-session']): LiveWsNotice {
    const encoded = encodeLiveWsNotice({
        channel: 'ws-channel',
        publisherId: 'publisher-a',
        scope,
        expiresAtMs: deadline,
        audience: { mode: 'room', groupRef, recipientSessionIds },
        message: roomMessage()
    });
    if (encoded.kind !== 'inline') {
        throw new Error('Expected inline fixture');
    }
    return encoded.notice;
}

function peerKeyNotice(): Extract<LiveWsNotice, { delivery: 'inbound-key'; }> {
    return {
        kind: 'live-ws',
        version: 1,
        channel: 'ws-channel',
        publisherId: 'publisher-a',
        scope,
        expiresAtMs: deadline,
        delivery: 'inbound-key',
        audienceMode: 'peer',
        inbound: { namespace: 'ws', reference: { senderId: 'sender', msgId: 'message-1' } }
    };
}

function roomUnicastSurface(
    message: ALMessage,
    groupRecipientPeerIds: readonly string[] | undefined
): ALInboundStoredPlanningRead & { readonly source: Extract<ALInboundStoredPlanningRead['source'], { kind: 'ws-client'; }>; } {
    return {
        msg: message,
        source: {
            kind: 'ws-client' as const,
            peerId: 'sender',
            authenticatedScope: scope,
            ...(groupRecipientPeerIds === undefined ? {} : { groupRecipientPeerIds })
        },
        nowMs: 1,
        supersedenceKey: null,
        supersedence: {},
        supersedenceTrackTtlMs: 1000
    };
}

/** The receiver prints a line for each key notice it cannot resolve; a test about something else keeps it quiet. */
function silenceConsoleError() {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    return errors;
}

function createReceiver(eligibleSessionIds: readonly string[] = ['remote-session', 'late-joiner'], nowMs: () => number = () => 1) {
    let callback: ((notice: LiveWsNotice) => Promise<void> | void) | undefined;
    const transport: LiveWsNoticeTransport = {
        publish: async () => {},
        subscribe: async (_channel, onNotice) => {
            callback = onNotice;
        }
    };
    const sent: Array<{ message: ALMessage; ids: readonly string[]; }> = [];
    const readDeliverySurface = vi.fn(async (): Promise<ALInboundStoredPlanningRead | undefined> => undefined);
    const eligible = (ids: readonly string[]) => ids.filter((id) => eligibleSessionIds.includes(id));
    const resolveBroad = vi.fn((): readonly string[] => ['remote-session']);
    const installed = installLiveWsNoticeSubscriber({
        transport,
        channel: 'ws-channel',
        publisherId: 'publisher-b',
        nowMs,
        inboundStores: [{ namespace: 'ws', readDeliverySurface }],
        resolveBroadRecipientSessionIds: resolveBroad,
        filterEligibleRecipientSessionIds: eligible,
        sendToTargetsWithResult: ({ message, recipientSessionIds }) => {
            sent.push({ message, ids: recipientSessionIds });
        }
    });
    return {
        installed,
        sent,
        readDeliverySurface,
        resolveBroad,
        receive: async (notice: LiveWsNotice) => {
            await installed;
            if (!callback) {
                throw new Error('Subscriber was not installed');
            }
            await callback(notice);
        }
    };
}

describe('live WS notice subscriber', () => {
    it('delivers a two-process notice only where the addressed socket is local', async () => {
        const callbacks: Array<(notice: LiveWsNotice) => Promise<void> | void> = [];
        const transport: LiveWsNoticeTransport = {
            publish: async (notice) => {
                for (const callback of callbacks) {
                    await callback(notice);
                }
            },
            subscribe: async (_channel, callback) => {
                callbacks.push(callback);
            }
        };
        const sentOnPublisher: string[] = [];
        const sentOnReceiver: string[] = [];
        const common = {
            transport,
            channel: 'ws-channel',
            nowMs: () => 1,
            inboundStores: [],
            resolveBroadRecipientSessionIds: () => []
        };
        await installLiveWsNoticeSubscriber({
            ...common,
            publisherId: 'publisher-a',
            filterEligibleRecipientSessionIds: () => [],
            sendToTargetsWithResult: ({ recipientSessionIds }) => {
                sentOnPublisher.push(...recipientSessionIds);
            }
        });
        await installLiveWsNoticeSubscriber({
            ...common,
            publisherId: 'publisher-b',
            filterEligibleRecipientSessionIds: (ids) => ids.filter((id) => id === 'remote-session'),
            sendToTargetsWithResult: ({ recipientSessionIds }) => {
                sentOnReceiver.push(...recipientSessionIds);
            }
        });

        await transport.publish(roomNotice(['remote-session']));

        expect(sentOnPublisher).toEqual([]);
        expect(sentOnReceiver).toEqual(['remote-session']);
    });

    it('sends a remote publisher notice once to the frozen locally eligible room session', async () => {
        const receiver = createReceiver();
        receiver.resolveBroad.mockReturnValue(['late-joiner']);
        receiver.readDeliverySurface.mockRejectedValue(new Error('canonical store unavailable'));
        await receiver.receive(roomNotice(['remote-session']));

        expect(receiver.sent).toEqual([{ message: roomMessage(), ids: ['remote-session'] }]);
    });

    it('never broadens an empty room audience or processes self, expired, or malformed notices', async () => {
        const receiver = createReceiver();
        receiver.resolveBroad.mockReturnValue(['late-joiner']);
        await receiver.receive(roomNotice([]));
        await receiver.receive({ ...roomNotice(), publisherId: 'publisher-b' });
        await receiver.receive({ ...roomNotice(), expiresAtMs: 1 });
        const malformed = structuredClone(roomNotice());
        Reflect.set(malformed, 'audience', { mode: 'room', groupRef, recipientSessionIds: [''] });
        await receiver.receive(malformed);

        expect(receiver.sent).toEqual([]);
    });

    it('delivers a server unicast of 8,000 bytes or more, carried inline, to its local addressee', async () => {
        const receiver = createReceiver();
        const message: ALMessage = { ...roomMessage(JSON.stringify('x'.repeat(9_000))), targets: { mode: 'unicast', toPeerId: 'remote-session' } };
        const encoded = encodeLiveWsNotice({
            channel: 'ws-channel',
            publisherId: 'publisher-a',
            scope,
            expiresAtMs: deadline,
            audience: { mode: 'peer', recipientSessionIds: ['remote-session'] },
            message
        });
        if (encoded.kind !== 'fragmented') {
            throw new Error('Expected fragmented fixture');
        }
        await receiver.receive(JSON.parse(encoded.serialized));

        expect(receiver.sent).toEqual([{ message, ids: ['remote-session'] }]);
    });

    it('resolves a broad notice against the local audience at receipt', async () => {
        const receiver = createReceiver();
        const message: ALMessage = { ...roomMessage(), targets: { mode: 'broadcast', scope: 'all', exceptPeerIds: ['excluded'] } };
        const encoded = encodeLiveWsNotice({
            channel: 'ws-channel',
            publisherId: 'publisher-a',
            expiresAtMs: deadline,
            audience: { mode: 'broad', targetMode: 'all' },
            message
        });
        if (encoded.kind !== 'inline') {
            throw new Error('Expected inline fixture');
        }
        await receiver.receive(encoded.notice);

        expect(receiver.resolveBroad).toHaveBeenCalledWith(message);
        expect(receiver.sent).toEqual([{ message, ids: ['remote-session'] }]);
    });

    it('resolves a world canonical key against the local audience at receipt, for a sender in the scope it names', async () => {
        silenceConsoleError();
        const receiver = createReceiver();
        const message: ALMessage = { ...roomMessage(), targets: { mode: 'broadcast', scope: 'world' } };
        const surface = (authenticatedScope: { applicationId: string; workspaceId: string; }, msg = message) => ({
            msg,
            source: { kind: 'ws-client' as const, peerId: 'sender', authenticatedScope },
            nowMs: 1,
            supersedenceKey: null,
            supersedence: {},
            supersedenceTrackTtlMs: 1000
        });
        receiver.readDeliverySurface.mockResolvedValue(surface({ applicationId: 'app', workspaceId: 'workspace' }));
        const encoded = encodeLiveWsNotice({
            channel: 'ws-channel',
            publisherId: 'publisher-a',
            scope: { applicationId: 'app', workspaceId: 'workspace' },
            expiresAtMs: deadline,
            audience: { mode: 'broad', targetMode: 'world' },
            message: { ...message, payload: { ...message.payload, resource: JSON.stringify('x'.repeat(8_000)) } },
            inbound: { namespace: 'ws', reference: { senderId: 'sender', msgId: 'message-1' } }
        });
        if (encoded.kind !== 'inbound-key') {
            throw new Error('Expected world key fixture');
        }
        await receiver.receive(encoded.notice);

        expect(receiver.sent).toEqual([{ message, ids: ['remote-session'] }]);
        receiver.readDeliverySurface.mockResolvedValue(
            surface({ applicationId: 'app', workspaceId: 'workspace' }, { ...message, targets: { mode: 'broadcast', scope: 'all' } })
        );
        await receiver.receive(encoded.notice);
        receiver.readDeliverySurface.mockResolvedValue(surface({ applicationId: 'other', workspaceId: 'workspace' }));
        await receiver.receive(encoded.notice);
        expect(receiver.sent).toHaveLength(1);
    });

    it('reads a 64 KiB canonical room message and sends only its persisted frozen audience', async () => {
        const receiver = createReceiver();
        const largeMessage = roomMessage(JSON.stringify('x'.repeat(64_000)));
        const encoded = encodeLiveWsNotice({
            channel: 'ws-channel',
            publisherId: 'publisher-a',
            scope,
            expiresAtMs: deadline,
            audience: { mode: 'room', groupRef, recipientSessionIds: Array.from({ length: 1000 }, (_, index) => `session-${index}`) },
            message: largeMessage,
            inbound: { namespace: 'ws', reference: { senderId: 'sender', msgId: 'message-1' } }
        });
        if (encoded.kind !== 'inbound-key') {
            throw new Error('Expected key fixture');
        }
        receiver.readDeliverySurface.mockResolvedValue({
            msg: largeMessage,
            source: {
                kind: 'ws-client',
                peerId: 'sender',
                authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' },
                groupRecipientPeerIds: ['remote-session']
            },
            nowMs: 1,
            supersedenceKey: null,
            supersedence: {},
            supersedenceTrackTtlMs: 1000
        });
        await receiver.receive(encoded.notice);

        expect(receiver.readDeliverySurface).toHaveBeenCalledWith({ senderId: 'sender', msgId: 'message-1' }, 1);
        expect(receiver.sent).toEqual([{ message: largeMessage, ids: ['remote-session'] }]);
    });

    it('applies a canonical room broadcast subset and exclusions to an oversized key notice', async () => {
        const receiver = createReceiver(['remote-session', 'late-joiner', 'excluded']);
        const message: ALMessage = {
            ...roomMessage(JSON.stringify('x'.repeat(9_000))),
            targets: {
                mode: 'broadcast',
                scope: 'room',
                groupRef,
                recipientPeerIds: ['remote-session', 'late-joiner'],
                exceptPeerIds: ['late-joiner']
            }
        };
        receiver.readDeliverySurface.mockResolvedValue({
            msg: message,
            source: {
                kind: 'ws-client',
                peerId: 'sender',
                authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' },
                groupRecipientPeerIds: ['remote-session', 'late-joiner', 'excluded']
            },
            nowMs: 1,
            supersedenceKey: null,
            supersedence: {},
            supersedenceTrackTtlMs: 1000
        });

        await receiver.receive(roomKeyNotice(message));

        expect(receiver.sent).toEqual([{ message, ids: ['remote-session'] }]);
    });

    it('excludes the sender from an oversized multicast key notice even when locally eligible', async () => {
        const receiver = createReceiver(['sender', 'remote-session']);
        const message = roomMessage(JSON.stringify('x'.repeat(9_000)));
        receiver.readDeliverySurface.mockResolvedValue({
            msg: message,
            source: {
                kind: 'ws-client',
                peerId: 'sender',
                authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' },
                groupRecipientPeerIds: ['sender', 'remote-session']
            },
            nowMs: 1,
            supersedenceKey: null,
            supersedence: {},
            supersedenceTrackTtlMs: 1000
        });

        await receiver.receive(roomKeyNotice(message));

        expect(receiver.sent).toEqual([{ message, ids: ['remote-session'] }]);
    });

    it('treats absent or mismatched canonical authority and unknown namespaces as misses', async () => {
        silenceConsoleError();
        const receiver = createReceiver();
        const key: Extract<LiveWsNotice, { delivery: 'inbound-key'; }> = {
            kind: 'live-ws',
            version: 1,
            channel: 'ws-channel',
            publisherId: 'publisher-a',
            scope,
            expiresAtMs: deadline,
            delivery: 'inbound-key',
            audienceMode: 'room',
            inbound: { namespace: 'ws', reference: { senderId: 'sender', msgId: 'message-1' } }
        };
        await receiver.receive(key);
        receiver.readDeliverySurface.mockResolvedValue({
            msg: roomMessage(),
            source: { kind: 'ws-client', peerId: 'sender', authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } },
            nowMs: 1,
            supersedenceKey: null,
            supersedence: {},
            supersedenceTrackTtlMs: 1000
        });
        await receiver.receive(key);
        receiver.readDeliverySurface.mockResolvedValue({
            msg: roomMessage(),
            source: {
                kind: 'ws-client',
                peerId: 'sender',
                authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' },
                groupRecipientPeerIds: ['remote-session']
            },
            nowMs: 1,
            supersedenceKey: null,
            supersedence: {},
            supersedenceTrackTtlMs: 1000
        });
        await receiver.receive({ ...key, inbound: { namespace: 'other', reference: key.inbound.reference } });

        expect(receiver.sent).toEqual([]);
    });

    it('rejects a canonical row whose source or scoped room target differs from the notice', async () => {
        silenceConsoleError();
        const receiver = createReceiver();
        const key: Extract<LiveWsNotice, { delivery: 'inbound-key'; }> = {
            kind: 'live-ws',
            version: 1,
            channel: 'ws-channel',
            publisherId: 'publisher-a',
            scope,
            expiresAtMs: deadline,
            delivery: 'inbound-key',
            audienceMode: 'room',
            inbound: { namespace: 'ws', reference: { senderId: 'sender', msgId: 'message-1' } }
        };
        const base: ALInboundStoredPlanningRead = {
            msg: roomMessage(),
            source: {
                kind: 'ws-client',
                peerId: 'sender',
                authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' },
                groupRecipientPeerIds: ['remote-session']
            },
            nowMs: 1,
            supersedenceKey: null,
            supersedence: {},
            supersedenceTrackTtlMs: 1000
        };
        for (
            const surface of [
                {
                    ...base,
                    source: {
                        kind: 'ws-client' as const,
                        peerId: 'another',
                        authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' },
                        groupRecipientPeerIds: ['remote-session']
                    }
                },
                { ...base, msg: { ...roomMessage(), targets: { mode: 'multicast' as const, groupRef: { ...groupRef, workspaceId: 'other' } } } },
                { ...base, msg: { ...roomMessage(), id: { ...roomMessage().id, msgId: 'another' } } }
            ]
        ) {
            receiver.readDeliverySurface.mockResolvedValue(surface);
            await receiver.receive(key);
        }
        expect(receiver.sent).toEqual([]);
    });

    it('drops key-only peer notices because the canonical unicast target has no persisted recipient scope', async () => {
        silenceConsoleError();
        const receiver = createReceiver();
        const message: ALMessage = { ...roomMessage(), targets: { mode: 'unicast', toPeerId: 'remote-session' } };
        receiver.readDeliverySurface.mockResolvedValue({
            msg: message,
            source: { kind: 'ws-client', peerId: 'sender', authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } },
            nowMs: 1,
            supersedenceKey: null,
            supersedence: {},
            supersedenceTrackTtlMs: 1000
        });
        await receiver.receive({
            kind: 'live-ws',
            version: 1,
            channel: 'ws-channel',
            publisherId: 'publisher-a',
            scope,
            expiresAtMs: deadline,
            delivery: 'inbound-key',
            audienceMode: 'peer',
            inbound: { namespace: 'ws', reference: { senderId: 'sender', msgId: 'message-1' } }
        });
        expect(receiver.sent).toEqual([]);
    });

    it('delivers a key-only peer notice of a room unicast to the addressee its stored admitted audience names', async () => {
        const receiver = createReceiver();
        const message: ALMessage = { ...roomMessage(), targets: { mode: 'unicast', toPeerId: 'remote-session', groupRef } };
        receiver.readDeliverySurface.mockResolvedValue(roomUnicastSurface(message, ['sender', 'remote-session']));
        await receiver.receive(peerKeyNotice());
        expect(receiver.sent).toEqual([{ message, ids: ['remote-session'] }]);
    });

    it.each([
        {
            refusal: 'the stored admitted audience does not name the addressee',
            targets: { mode: 'unicast' as const, toPeerId: 'remote-session', groupRef },
            groupRecipientPeerIds: ['sender', 'late-joiner']
        },
        {
            refusal: 'the room\'s scope differs from the notice\'s',
            targets: { mode: 'unicast' as const, toPeerId: 'remote-session', groupRef: { ...groupRef, workspaceId: 'other' } },
            groupRecipientPeerIds: ['sender', 'remote-session']
        },
        {
            refusal: 'the stored row has no admitted audience',
            targets: { mode: 'unicast' as const, toPeerId: 'remote-session', groupRef },
            groupRecipientPeerIds: undefined
        }
    ])('drops a key-only peer notice of a room unicast when $refusal', async ({ targets, groupRecipientPeerIds }) => {
        silenceConsoleError();
        const receiver = createReceiver();
        receiver.readDeliverySurface.mockResolvedValue(roomUnicastSurface({ ...roomMessage(), targets }, groupRecipientPeerIds));
        await receiver.receive(peerKeyNotice());
        expect(receiver.sent).toEqual([]);
    });

    it('delivers a key-only peer notice of an RTC signal that names a room by its sender\'s stored scope, not its room\'s audience', async () => {
        silenceConsoleError();
        const receiver = createReceiver();
        const message: ALMessage = {
            ...rtcSignalMessage(),
            targets: { mode: 'unicast', toPeerId: 'remote-session', groupRef }
        };
        receiver.readDeliverySurface.mockResolvedValue(roomUnicastSurface(message, ['sender', 'late-joiner']));
        await receiver.receive(peerKeyNotice());
        expect(receiver.sent).toEqual([{ message, ids: ['remote-session'] }]);

        receiver.sent.length = 0;
        const otherScope = roomUnicastSurface(message, ['sender', 'remote-session']);
        receiver.readDeliverySurface.mockResolvedValue({
            ...otherScope,
            source: { ...otherScope.source, authenticatedScope: { applicationId: 'other', workspaceId: 'workspace' } }
        });
        await receiver.receive(peerKeyNotice());
        expect(receiver.sent).toEqual([]);
    });

    it('drops a key-only peer notice of a unicast on a room topic that names no room, even when its stored row lists the addressee', async () => {
        silenceConsoleError();
        const receiver = createReceiver();
        const message: ALMessage = { ...roomMessage(), targets: { mode: 'unicast', toPeerId: 'remote-session' } };
        receiver.readDeliverySurface.mockResolvedValue(roomUnicastSurface(message, ['sender', 'remote-session']));
        await receiver.receive(peerKeyNotice());
        expect(receiver.sent).toEqual([]);
    });

    it('drops a key-only peer notice of a room unicast addressed to its origin\'s own session', async () => {
        silenceConsoleError();
        const receiver = createReceiver(['sender', 'remote-session']);
        const message: ALMessage = { ...roomMessage(), targets: { mode: 'unicast', toPeerId: 'sender', groupRef } };
        receiver.readDeliverySurface.mockResolvedValue(roomUnicastSurface(message, ['sender', 'remote-session']));
        await receiver.receive(peerKeyNotice());
        expect(receiver.sent).toEqual([]);
    });

    it('prints one line for each key notice it cannot resolve, naming why, and none for one it resolves or one that expired', async () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        onTestFinished(() => errors.mockRestore());
        let now = 1;
        const receiver = createReceiver(['remote-session'], () => now);
        const message: ALMessage = { ...roomMessage(), targets: { mode: 'unicast', toPeerId: 'remote-session', groupRef } };
        const stored = roomUnicastSurface(message, ['sender', 'remote-session']);
        const notice = peerKeyNotice();
        const line = (reason: string) => [
            `Live WS inbound-key notice not resolved (audienceMode peer, senderId sender, msgId message-1): ${reason}`
        ];

        await receiver.receive({ ...notice, inbound: { namespace: 'other', reference: { senderId: 'sender', msgId: 'message-1' } } });
        await receiver.receive(notice);
        receiver.readDeliverySurface.mockResolvedValueOnce({ ...stored, source: { kind: 'trusted-server' } });
        await receiver.receive(notice);
        receiver.readDeliverySurface.mockResolvedValueOnce({ ...stored, source: { ...stored.source, peerId: 'another' } });
        await receiver.receive(notice);
        receiver.readDeliverySurface.mockResolvedValueOnce({ ...stored, msg: { ...message, id: { ...message.id, msgId: 'another' } } });
        await receiver.receive(notice);
        receiver.readDeliverySurface.mockResolvedValueOnce({ ...stored, msg: { ...message, constraints: { expiresAtMs: deadline - 1 } } });
        await receiver.receive(notice);
        receiver.readDeliverySurface.mockResolvedValueOnce(roomUnicastSurface(message, ['sender']));
        await receiver.receive(notice);
        receiver.readDeliverySurface.mockResolvedValueOnce(
            roomUnicastSurface({ ...message, targets: { ...message.targets!, toPeerId: 'absent-session' } as ALMessage['targets'] }, [
                'sender',
                'absent-session'
            ])
        );
        await receiver.receive(notice);
        receiver.readDeliverySurface.mockImplementationOnce(async () => {
            now = deadline;
            return undefined;
        });
        await receiver.receive(notice);

        expect(errors.mock.calls).toEqual([
            line('unknown store namespace'),
            line('no stored row'),
            line('stored row is not a ws-client message'),
            line('stored row names another sender'),
            line('stored row names another msgId'),
            line('stored row expires before the notice'),
            line('audience cannot be rebuilt from the stored row')
        ]);
        expect(receiver.sent).toEqual([]);
    });

    it('delivers a keyed unicast that names no room only in its sender\'s persisted scope, from its sender', async () => {
        // Pins R21's large unicast outside a room, recovered with the RTC signal's rule.
        const receiver = createReceiver();
        const message: ALMessage = {
            ...roomMessage(),
            route: { ...roomMessage().route, topicId: 'app.notice' },
            payload: { ...roomMessage().payload, typeId: 'app.notice' },
            targets: { mode: 'unicast', toPeerId: 'remote-session' }
        };
        const canonical = {
            msg: message,
            source: { kind: 'ws-client' as const, peerId: 'sender', authenticatedScope: scope },
            nowMs: 1,
            supersedenceKey: null,
            supersedence: {},
            supersedenceTrackTtlMs: 1000
        };
        const notice: LiveWsNotice = {
            kind: 'live-ws',
            version: 1,
            channel: 'ws-channel',
            publisherId: 'publisher-a',
            scope,
            expiresAtMs: deadline,
            delivery: 'inbound-key',
            audienceMode: 'peer',
            inbound: { namespace: 'ws', reference: { senderId: 'sender', msgId: 'message-1' } }
        };
        const otherScope = { ...canonical.source, authenticatedScope: { ...scope, workspaceId: 'other' } };
        const sentPerRow: (readonly (readonly string[])[])[] = [];
        for (const row of [canonical, { ...canonical, source: otherScope }, { ...canonical, source: { ...canonical.source, peerId: 'relay' } }]) {
            receiver.readDeliverySurface.mockResolvedValue(row);
            await receiver.receive(notice);
            sentPerRow.push(receiver.sent.splice(0).map(({ ids }) => ids));
        }

        expect(sentPerRow).toEqual([[['remote-session']], [], []]);
    });

    it('delivers a keyed RTC signal only with exact persisted sender scope and target', async () => {
        silenceConsoleError();
        const receiver = createReceiver();
        const message: ALMessage = {
            ...roomMessage(),
            route: { ...roomMessage().route, topicId: 'rtc-signaling' },
            payload: { ...roomMessage().payload, typeId: 'rtc-signaling' },
            targets: { mode: 'unicast', toPeerId: 'remote-session' }
        };
        const canonical = {
            msg: message,
            source: { kind: 'ws-client' as const, peerId: 'sender', authenticatedScope: scope },
            nowMs: 1,
            supersedenceKey: null,
            supersedence: {},
            supersedenceTrackTtlMs: 1000
        };
        const notice: LiveWsNotice = {
            kind: 'live-ws',
            version: 1,
            channel: 'ws-channel',
            publisherId: 'publisher-a',
            scope,
            expiresAtMs: deadline,
            delivery: 'inbound-key',
            audienceMode: 'peer',
            inbound: { namespace: 'ws', reference: { senderId: 'sender', msgId: 'message-1' } }
        };
        receiver.readDeliverySurface.mockResolvedValue(canonical);
        await receiver.receive(notice);
        expect(receiver.sent).toEqual([{ message, ids: ['remote-session'] }]);

        receiver.sent.length = 0;
        receiver.readDeliverySurface.mockResolvedValue({
            ...canonical,
            source: { ...canonical.source, authenticatedScope: { applicationId: 'other', workspaceId: 'workspace' } }
        });
        await receiver.receive(notice);
        expect(receiver.sent).toEqual([]);

        receiver.readDeliverySurface.mockResolvedValue({ ...canonical, msg: { ...message, targets: { mode: 'unicast', toPeerId: 'other' } } });
        await receiver.receive(notice);
        expect(receiver.sent).toEqual([]);

        receiver.readDeliverySurface.mockResolvedValue(canonical);
        await receiver.receive({ ...notice, expiresAtMs: 1 });
        expect(receiver.sent).toEqual([]);
    });

    it('accepts an earlier logical deadline when a canonical room message has no AL expiry', async () => {
        const receiver = createReceiver();
        const { constraints: _constraints, ...withoutExpiry } = roomMessage();
        const message: ALMessage = withoutExpiry;
        receiver.readDeliverySurface.mockResolvedValue({
            msg: message,
            source: {
                kind: 'ws-client',
                peerId: 'sender',
                authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' },
                groupRecipientPeerIds: ['remote-session']
            },
            nowMs: 1,
            supersedenceKey: null,
            supersedence: {},
            supersedenceTrackTtlMs: 1000
        });
        await receiver.receive({
            kind: 'live-ws',
            version: 1,
            channel: 'ws-channel',
            publisherId: 'publisher-a',
            scope,
            expiresAtMs: deadline,
            delivery: 'inbound-key',
            audienceMode: 'room',
            inbound: { namespace: 'ws', reference: { senderId: 'sender', msgId: 'message-1' } }
        });
        expect(receiver.sent).toEqual([{ message, ids: ['remote-session'] }]);
    });
});

function rtcSignalMessage(): ALMessage {
    return {
        ...roomMessage(),
        route: { ...roomMessage().route, topicId: 'rtc-signaling' },
        payload: { ...roomMessage().payload, typeId: 'rtc-signaling' },
        targets: { mode: 'unicast', toPeerId: 'remote-session' }
    };
}

function roomKeyNotice(message: ALMessage): LiveWsNotice {
    const encoded = encodeLiveWsNotice({
        channel: 'ws-channel',
        publisherId: 'publisher-a',
        scope,
        expiresAtMs: deadline,
        audience: { mode: 'room', groupRef, recipientSessionIds: ['remote-session'] },
        message,
        inbound: { namespace: 'ws', reference: { senderId: 'sender', msgId: 'message-1' } }
    });
    if (encoded.kind !== 'inbound-key') {
        throw new Error('Expected oversized room key fixture');
    }
    return encoded.notice;
}
