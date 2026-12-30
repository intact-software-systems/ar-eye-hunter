import {
    newALMulticastMessage,
    newALRoute,
    newALUnicastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';

import { createProofRtcSignal, type ProofRtcSignal } from './create-proof-rtc-signal.mts';

/** What a server passes straight on and stores nowhere: an RTC signal, and what an application sends as fast (D1425). */
export const PROOF_DIRECT_MESSAGE_KINDS = ['signal', 'fast-to-member', 'fast-to-room'] as const;

export type ProofDirectMessageKind = typeof PROOF_DIRECT_MESSAGE_KINDS[number];

const FAST_TOPIC = { topicId: 'app.cluster-proof.input', fanout: 'live-only', allowsFast: true } as const;

/** The setting of every process a proof sends fast messages to: a topic takes them only when its server says so. */
export const PROOF_DIRECT_MESSAGE_ENVIRONMENT = {
    RALLAR_ROOM_SCOPED_WS_TOPICS_JSON: JSON.stringify([FAST_TOPIC])
} as const;

/** As long as a browser gives a signal, so that one that comes late is seen, and not dropped as expired. */
const FAST_MESSAGE_TTL_MS = 30_000;

/** One message of the kind. Only `fast-to-room` is not addressed to the recipient, who gets it as a member of the room. */
export function createProofDirectMessage(kind: ProofDirectMessageKind, input: ProofRtcSignal.Input): ALMessage {
    if (kind === 'signal') {
        return createProofRtcSignal(input);
    }
    const { senderSessionId, recipientSessionId, room, index, createdAtEpochMs, descriptionCharacters = 0 } = input;
    const content = {
        createdAtEpochMs,
        senderId: senderSessionId,
        route: newALRoute(FAST_TOPIC.topicId, room.groupId, String(index)),
        typeId: 'cluster-proof.input.v1',
        resource: { index, description: 'x'.repeat(descriptionCharacters) }
    };
    const options = { reliability: 'fast', ttlMs: FAST_MESSAGE_TTL_MS, groupRef: room } as const;
    return kind === 'fast-to-room'
        ? newALMulticastMessage({ ...content, groupRef: room, options })
        : newALUnicastMessage({ ...content, toPeerId: recipientSessionId, options });
}

export function isProofDirectMessage({ route }: Pick<ALMessage, 'route'>): boolean {
    return route.topicId === AppTopics.rtcSignaling || route.topicId === FAST_TOPIC.topicId;
}
