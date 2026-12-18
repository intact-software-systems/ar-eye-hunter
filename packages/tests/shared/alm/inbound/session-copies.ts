import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';

import { INBOUND_TEST_SELF_PEER_ID, INBOUND_TEST_SENDER_PEER_ID } from '../inbound-runtime-test-fixture.ts';

const ROOM = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room' };

export interface SessionCopy {
    readonly orderingKey: string;
    readonly seq: number;
    /** The sequence the copy's record names as this session's prior. */
    readonly priorSeq: number;
    readonly supersedenceKey?: string;
    /** Absent, a minute; `null`, the copy names no lifetime. */
    readonly ttlMs?: number | null;
    /** Absent, the channel's default, `volatile`. */
    readonly durability?: 'local-inbox';
    /** Whether the sender asks this session for a receipt; absent, it asks none. */
    readonly receipted?: boolean;
}

/** The sender's room copy at `seq` of the conversation `orderingKey`, frozen to this session, its record naming `priorSeq` as this session's prior. */
export function session(copy: SessionCopy): ALMessage {
    const message = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: INBOUND_TEST_SENDER_PEER_ID,
        route: { topicId: 'chat', resourceId: `${copy.orderingKey}-${copy.seq}`, contextId: 'room' },
        groupRef: ROOM,
        typeId: 'chat.message.v1',
        resource: { text: String(copy.seq) },
        options: {
            ack: copy.receipted === true ? 'receiver' : 'none',
            reliability: 'at-least-once',
            ...(copy.ttlMs === null ? {} : { ttlMs: copy.ttlMs ?? 60_000 }),
            qos: {
                ...(copy.supersedenceKey === undefined ? {} : { supersedence: { algo: 'latest-wins', opts: { supersedenceKey: copy.supersedenceKey } } }),
                ...(copy.durability === undefined ? {} : { durability: { algo: copy.durability } })
            }
        }
    });
    const frozen = toALFrozenMulticastMessage(
        { ...message, id: { ...message.id, msgId: `${copy.orderingKey}-${copy.seq}` } },
        { recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID], snapshotVersion: 1 }
    );
    return {
        ...frozen,
        ordering: { orderingKey: copy.orderingKey, seq: copy.seq, priorSeqByRecipient: { [INBOUND_TEST_SELF_PEER_ID]: copy.priorSeq } }
    };
}

/** The copy with its repair turned off by the sender's QoS. */
export function withoutRepair(msg: ALMessage): ALMessage {
    return { ...msg, qos: { ...msg.qos, repair: { algo: 'none' } } } as ALMessage;
}
