import { describe, expect, it } from 'vitest';

import type { ALMessage, ALTargets } from '@shared/al-contracts/al-contract.ts';
import { planALMessageHandling, type ALMessageHandlingPlan } from '@shared/al-contracts/al-policy.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { toWsQueueBoxServerInboundPlan } from '@shared/services/ws-queue-box-server/ws-queue-box-server-inbound-plan.ts';

const SERVER = 'server';
const NOW = 1_800_000_000_000;
const SCOPE = { applicationId: 'app', workspaceId: 'workspace' };
const ROOM = { ...SCOPE, groupId: 'room-1' };

/** `hop` is asked as the QoS ACK algorithm, the server's own answer; the others as the delivery's receipt. */
type RequestedAck = 'none' | 'hop' | 'receiver';

function message(targets: ALTargets, ack: RequestedAck): ALMessage {
    return {
        id: { v: 4, msgId: `msg-${ack}`, ts: NOW, senderId: 'alice', traceId: 'trace-inbound-plan' },
        route: { topicId: 'chat', resourceId: 'line', contextId: 'context' },
        targets,
        ...(ack === 'hop'
            ? { delivery: { reliability: 'at-least-once', ack: 'none' }, qos: { ack: { algo: 'hop' } } }
            : { delivery: { reliability: ack === 'none' ? 'best-effort' : 'at-least-once', ack } }),
        payload: { typeId: 'chat.v1', contentType: 'application/json', resource: '{}' }
    };
}

/** The planner's view of a send on this server: the addressee is connected here or nowhere the server knows. */
function plannedAtServer(sent: ALMessage, connectedPeerIds: readonly string[]): ALMessageHandlingPlan {
    return planALMessageHandling(sent, {
        nowMs: NOW,
        selfPeerId: SERVER,
        fromPeerId: 'alice',
        connectedPeerIds,
        groupMemberPeerIds: connectedPeerIds,
        overlayNeighborPeerIds: connectedPeerIds
    });
}

function clientSource(groupRecipientPeerIds?: readonly string[]): ALInboundMessageRuntime.Source {
    return groupRecipientPeerIds === undefined
        ? { kind: 'ws-client', peerId: 'alice', authenticatedScope: SCOPE }
        : { kind: 'ws-client', peerId: 'alice', authenticatedScope: SCOPE, groupRecipientPeerIds };
}

interface PlanCase {
    readonly targets: ALTargets;
    readonly ack: RequestedAck;
    readonly routerOwnsRoomAndUnicastFanout: boolean;
    readonly connectedPeerIds?: readonly string[];
    readonly groupRecipientPeerIds?: readonly string[];
}

function planned(input: PlanCase): { readonly before: ALMessageHandlingPlan; readonly after: ALMessageHandlingPlan; } {
    const sent = message(input.targets, input.ack);
    const before = plannedAtServer(sent, input.connectedPeerIds ?? []);
    const after = toWsQueueBoxServerInboundPlan({
        plan: before,
        message: sent,
        source: clientSource(input.groupRecipientPeerIds),
        serverPeerId: SERVER,
        routerOwnsRoomAndUnicastFanout: input.routerOwnsRoomAndUnicastFanout
    });
    return { before, after };
}

const PAST_SERVER: ALTargets = { mode: 'unicast', toPeerId: 'bob' };

describe('the WS server plan of a unicast that names no room', () => {
    it.each([
        { connectedPeerIds: [], where: 'on another process' },
        { connectedPeerIds: ['bob'], where: 'on this process' }
    ])('is handed to the router when the router owns the fan-out, its addressee $where', ({ connectedPeerIds }) => {
        // Pins the R21 loss: a forward written only to sockets on the process that claims it.
        const { after } = planned({ targets: PAST_SERVER, ack: 'none', routerOwnsRoomAndUnicastFanout: true, connectedPeerIds });

        expect(after.localDelivery.enabled).toBe(true);
    });

    it.each([
        { ack: 'none' as const, serverAck: { enabled: false, algo: 'none' } },
        { ack: 'hop' as const, serverAck: { enabled: true, algo: 'hop', toPeerId: 'alice', deferred: false } },
        { ack: 'receiver' as const, serverAck: { enabled: false, algo: 'receiver', deferred: false } }
    ])('answers an `$ack` send with the server\'s own ACK only where it speaks for the server', ({ ack, serverAck }) => {
        // Pins the server's ACK standing in for an addressee's `receiver` confirmation.
        const { after } = planned({ targets: PAST_SERVER, ack, routerOwnsRoomAndUnicastFanout: true });

        expect(after.ack).toMatchObject(serverAck);
    });

    it.each(['none', 'hop', 'receiver'] as const)('is left as planned for a service that forwards it, `%s`', (ack) => {
        // Pins a standalone WS server losing its own forward of a unicast.
        const { before, after } = planned({ targets: PAST_SERVER, ack, routerOwnsRoomAndUnicastFanout: false });

        expect(after).toEqual(before);
    });

    it.each([
        { ack: 'none' as const, routerOwnsRoomAndUnicastFanout: true },
        { ack: 'receiver' as const, routerOwnsRoomAndUnicastFanout: true },
        { ack: 'receiver' as const, routerOwnsRoomAndUnicastFanout: false }
    ])(
        'is left as planned when addressed to the server, `$ack`, router owns: $routerOwnsRoomAndUnicastFanout',
        (input) => {
            // Pins a unicast to the server losing the server's own ACK, which here is the addressee's.
            const { before, after } = planned({ ...input, targets: { mode: 'unicast', toPeerId: SERVER } });

            expect(after).toEqual(before);
        }
    );

    it('leaves a unicast addressed to its own sender as planned', () => {
        // Pins a unicast the planner gives no next hop being handed to the router and written back to its sender.
        const { before, after } = planned({
            targets: { mode: 'unicast', toPeerId: 'alice' },
            ack: 'none',
            routerOwnsRoomAndUnicastFanout: true,
            connectedPeerIds: ['alice']
        });

        expect(after).toEqual(before);
    });

    it('leaves a broadcast that names no room as planned', () => {
        // Pins the change reaching past unicasts: a principal or `all` broadcast keeps the WS server's forward.
        const { before, after } = planned({
            targets: { mode: 'broadcast', scope: 'all' },
            ack: 'none',
            routerOwnsRoomAndUnicastFanout: true,
            connectedPeerIds: ['bob']
        });

        expect(after).toEqual(before);
    });
});

describe('the WS server plan of a room unicast', () => {
    it.each([
        { ack: 'none' as const, serverAck: { enabled: false, algo: 'none' } },
        { ack: 'hop' as const, serverAck: { enabled: true, algo: 'hop', toPeerId: 'alice' } },
        { ack: 'receiver' as const, serverAck: { enabled: false, algo: 'receiver', deferred: false } }
    ])('is handed to the router with the same ACK, `$ack`', ({ ack, serverAck }) => {
        // Pins the room unicast's plan moving with the room-less one's.
        const { after } = planned({
            targets: { mode: 'unicast', toPeerId: 'bob', groupRef: ROOM },
            ack,
            routerOwnsRoomAndUnicastFanout: true,
            groupRecipientPeerIds: ['alice', 'bob']
        });

        expect([after.localDelivery.enabled, after.ack]).toMatchObject([true, serverAck]);
    });
});
