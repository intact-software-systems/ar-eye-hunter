import { isApiJsonObject, type ApiJsonObject } from '../../../../shared/api/api-json-value.ts';
import { isSameGroupRef } from '../../../../shared/api/api-type-utils.ts';
import {
    isGroupLayoutIdentity,
    type GroupLayoutIdentity
} from '../../../../shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupRef } from '../../../../shared/api/group-types.ts';
import { decodeExactGroupRef } from '../../../../shared/encoding/decode-exact-group-ref.ts';
import { isIdentityList } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { decodeRtcPeerSendStatus } from '../../runtime/decode-rtc-peer-send-status.ts';
import { isNonEmptyText } from '../artifact-json-value-guards.ts';
import { decodeSelectionRoom } from '../mixed-rtc/send-diagnosis/compute-fleet-selection.ts';
import type { AgentObservations } from './read-rtc-teardown-observations.ts';

interface LayoutSend {
    readonly selection: ApiJsonObject;
    readonly at: number;
    readonly room: GroupRef;
    readonly layout: GroupLayoutIdentity;
    readonly desired: Set<string>;
    readonly sent: Set<string> | undefined;
    readonly readyAtSend: boolean | null;
}
export interface SendPair {
    readonly agent: AgentObservations;
    readonly opening: LayoutSend;
    readonly closing: LayoutSend;
}

export function decodeSendPair(agent: AgentObservations): SendPair | undefined {
    const { openingLayout, closingLayout, sends } = agent;
    if (
        openingLayout === undefined || closingLayout === undefined || openingLayout >= closingLayout ||
        sends.length !== 2
    ) {
        return undefined;
    }
    const [session] = agent.sessions;
    const owner = agent.sessions.size === 1 ? session : undefined;
    const opening = decodeSend(sends.find(({ at }) => at >= openingLayout && at < closingLayout), owner);
    const closing = decodeSend(sends.find(({ at }) => at >= closingLayout), owner);
    if (!opening || !closing || !isSameGroupRef(opening.room, closing.room)) {
        return undefined;
    }
    return { agent, opening, closing };
}

function decodeSend(
    send: { at: number; data: ApiJsonObject; } | undefined,
    session: string | undefined
): LayoutSend | undefined {
    if (!send || !isApiJsonObject(send.data.selection) || !isApiJsonObject(send.data.selection.room)) {
        return undefined;
    }
    const { acceptedLayoutIdentity, desiredPeerIds } = send.data.selection.room;
    if (
        !isGroupLayoutIdentity(acceptedLayoutIdentity) || acceptedLayoutIdentity.state !== 'active' ||
        !isIdentityList(desiredPeerIds)
    ) {
        return undefined;
    }
    try {
        const room = decodeExactGroupRef(send.data.roomRef, 'send');
        const targets = isIdentityList(send.data.peerIds) ? send.data.peerIds : undefined;
        const snapshot = targets && session ? decodeSelectionRoom(send.data.selection, session, targets) : undefined;
        return {
            at: send.at,
            selection: send.data.selection.room,
            room,
            layout: acceptedLayoutIdentity,
            desired: new Set(desiredPeerIds),
            readyAtSend: snapshot ? snapshot.room.state === 'open' && snapshot.room.readiness === 'fully-ready' : null,
            sent: targets && decodeSentPeers(targets, send.data)
        };
    }
    catch {
        return undefined;
    }
}

function decodeSentPeers(peerIds: readonly string[], { results }: ApiJsonObject): Set<string> | undefined {
    if (!Array.isArray(results) || results.length !== peerIds.length) {
        return undefined;
    }
    const remaining = new Set(peerIds);
    const sent = new Set<string>();
    for (const row of results) {
        if (
            !isApiJsonObject(row) || !isNonEmptyText(row.peerId) || !remaining.delete(row.peerId) ||
            !isApiJsonObject(row.result) || typeof row.result.status !== 'string'
        ) {
            return undefined;
        }
        const status = decodeRtcPeerSendStatus(row.result.status);
        if (!status) {
            return undefined;
        }
        if (status === 'sent') {
            sent.add(row.peerId);
        }
    }
    return sent;
}
