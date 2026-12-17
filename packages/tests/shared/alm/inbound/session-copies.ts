import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';

import { INBOUND_TEST_SELF_PEER_ID, INBOUND_TEST_SENDER_PEER_ID } from '../inbound-runtime-test-fixture.ts';

const ROOM = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room' };

export interface SessionCopy {
    readonly seq: number;
    /** The sequence the copy's record names as this session's prior. */
    readonly priorSeq: number;
    readonly supersedenceKey?: string;
    readonly ttlMs?: number;
}

/** The sender's room copy at `seq`, frozen to this session, its record naming `priorSeq` as this session's prior. */
export function session(copy: SessionCopy): ALMessage {
    const message = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: INBOUND_TEST_SENDER_PEER_ID,
        route: { topicId: 'chat', resourceId: String(copy.seq), contextId: 'room' },
        groupRef: ROOM,
        typeId: 'chat.message.v1',
        resource: { text: String(copy.seq) },
        options: {
            ack: 'none',
            reliability: 'at-least-once',
            ttlMs: copy.ttlMs ?? 60_000,
            ...(copy.supersedenceKey === undefined ? {} : {
                qos: { supersedence: { algo: 'latest-wins', opts: { supersedenceKey: copy.supersedenceKey } } }
            })
        }
    });
    const frozen = toALFrozenMulticastMessage(
        { ...message, id: { ...message.id, msgId: String(copy.seq) } },
        { recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID], snapshotVersion: 1 }
    );
    return {
        ...frozen,
        ordering: { orderingKey: 'chat', seq: copy.seq, priorSeqByRecipient: { [INBOUND_TEST_SELF_PEER_ID]: copy.priorSeq } }
    };
}

/** The copy with its repair turned off by the sender's QoS. */
export function withoutRepair(msg: ALMessage): ALMessage {
    return { ...msg, qos: { ...msg.qos, repair: { algo: 'none' } } } as ALMessage;
}
