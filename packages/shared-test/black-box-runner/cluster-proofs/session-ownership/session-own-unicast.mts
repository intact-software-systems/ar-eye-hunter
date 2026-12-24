import { newALBroadcastMessage, newALEventRoute } from '@shared/al-contracts/al-contract.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/normalize-al-qos-policy.ts';
import { toALOutboundMessage } from '@shared/alm/outbound/to-al-outbound-message.ts';
import {
    createRallarCrdtCatchUpRequestEnvelope,
    RALLAR_CRDT_CATCH_UP_REQUEST_TYPE_ID,
    RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID
} from '@shared/crdt/crdt-durable-log.ts';
import { RALLAR_CRDT_APP_TOPIC_ID } from '@shared/crdt/crdt-types.ts';
import type { ProofSession } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import type { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';
import type { SessionOwnershipTrial } from './session-ownership-trial.mts';
import { waitForOutcome } from './wait-for-outcome.mts';

/** How long the server's answer has to arrive on the socket that asked. */
const OWN_UNICAST_TIMEOUT_MS = 3_000;

export interface SessionOwnUnicastInput {
    readonly trial: SessionOwnershipTrial;
    readonly session: ProofSession;
    /** The session's newest socket, which asks. */
    readonly successor: SessionOwnershipProofSocket;
    /** The socket the session left, still open on a process that cannot answer for it. */
    readonly predecessor: SessionOwnershipProofSocket;
}

/** Counts, when called, the answers each socket has taken: a late one on the socket the session left still shows. */
export type ReadSessionOwnUnicastViolations = () => readonly string[];

/**
 * The session asks, on its newest socket, for a CRDT catch-up of an empty document of its own principal. The server
 * answers the asking session with a live-only unicast of its own, which has no stored row: the process holding the
 * newest connection writes it there while it may still await the holder of the old one (D1254).
 */
export async function askSessionOwnUnicast(input: SessionOwnUnicastInput): Promise<ReadSessionOwnUnicastViolations> {
    const { trial, session, successor, predecessor } = input;
    const requestId = `session-ownership-${crypto.randomUUID()}`;
    const request = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: session.sessionId,
        route: newALEventRoute(RALLAR_CRDT_APP_TOPIC_ID, session.clientId),
        scope: 'world',
        typeId: RALLAR_CRDT_CATCH_UP_REQUEST_TYPE_ID,
        resource: createRallarCrdtCatchUpRequestEnvelope({
            requestId,
            document: {
                ...trial.scope,
                scope: 'principal',
                documentType: 'black-box-map',
                documentId: `session-ownership-${session.sessionId}`,
                principalId: session.clientId
            },
            replicaId: `session-ownership-${session.sessionId}`,
            createdAtEpochMs: Date.now(),
            afterSequence: 0
        })
    });
    const askedAtEpochMs = Date.now();
    successor.send(toALOutboundMessage(request, normalizeALQosPolicy(request).effective));
    const countAnswers = (socket: SessionOwnershipProofSocket) =>
        socket.frames.filter((frame) =>
            frame.payload.typeId === RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID && frame.payload.resource.includes(requestId)
        ).length;
    const hasArrived = await waitForOutcome(() => countAnswers(successor) > 0, OWN_UNICAST_TIMEOUT_MS);
    // Read on the proof's poll, so it is late by one poll interval at most.
    const ownUnicastArrivalMs = hasArrived ? Date.now() - askedAtEpochMs : null;
    return () => {
        const [onSuccessor, onPredecessor] = [countAnswers(successor), countAnswers(predecessor)];
        trial.setReadings({
            ownUnicastOnSuccessor: onSuccessor,
            ownUnicastOnPredecessor: onPredecessor,
            ownUnicastArrivalMs
        });
        return [
            ...(onSuccessor === 1
                ? []
                : [
                    `the server's own unicast arrived ${onSuccessor} times on the session's newest socket on ` +
                    `${successor.process} within ${OWN_UNICAST_TIMEOUT_MS} ms; expected once`
                ]),
            ...(onPredecessor === 0
                ? []
                : [
                    `the server's own unicast arrived ${onPredecessor} times on the socket on ${predecessor.process} ` +
                    'the session left; expected never'
                ])
        ];
    };
}
