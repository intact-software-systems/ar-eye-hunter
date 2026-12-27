import type { RallarTypedMessageChannel } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { rallar } from '@shared-web/browser/rallar.ts';
import { toError } from '@shared/resilience/to-error.ts';

import {
    EDGE_TRIAL_PROBE_TYPE_ID,
    type EdgeTrialLinkObservation,
    type EdgeTrialProbeRecord,
    type EdgeTrialProbeSend
} from '../edge-trial-contract.ts';

/** The lifetime that AR Eye Hunter gives a position it relays to its director. */
const PROBE_TTL_MS = 1_000;

interface ProbePayload {
    readonly number: number;
}

export interface EdgeTrialProbeDependencies {
    readonly messages: typeof rallar.messages;
    readonly roomId: string;
    readonly reportFailure: (error: Error) => void;
}

/** Sends one page the kind of message that AR Eye Hunter relays a position in: to one recipient, with no receipt and no resend. */
export class EdgeTrialProbe {
    private readonly dependencies: EdgeTrialProbeDependencies;
    private readonly channel: RallarTypedMessageChannel<ProbePayload>;
    private readonly probeSends: EdgeTrialProbeSend[] = [];
    private readonly probeReceipts: EdgeTrialProbeRecord[] = [];
    private sending: ReturnType<typeof setInterval> | undefined;

    constructor(dependencies: EdgeTrialProbeDependencies) {
        this.dependencies = dependencies;
        this.channel = dependencies.messages.room<ProbePayload>({
            typeId: EDGE_TRIAL_PROBE_TYPE_ID,
            topicId: 'room.edge.probe',
            purpose: 'notification',
            access: 'members',
            roomId: dependencies.roomId
        });
    }

    startReceiving(): void {
        this.channel.onRtc(({ number }) => {
            this.probeReceipts.push({ number, atMs: Date.now() });
        });
    }

    startSending({ toSessionId, intervalMs }: { readonly toSessionId: string; readonly intervalMs: number; }): void {
        this.sending = setInterval(() => this.sendNext(toSessionId), intervalMs);
    }

    stopSending(): void {
        clearInterval(this.sending);
    }

    readRecord(): Pick<EdgeTrialLinkObservation, 'probeSends' | 'probeReceipts'> {
        return { probeSends: this.probeSends, probeReceipts: this.probeReceipts };
    }

    private sendNext(toSessionId: string): void {
        const number = this.probeSends.length + 1;
        this.probeSends.push({ number, atMs: Date.now(), toSessionId });
        this.channel.sendRtc({ number }, {
            ack: 'none',
            reliability: 'best-effort',
            ttlMs: PROBE_TTL_MS,
            recipientPeerIds: [toSessionId]
        }).catch((error) => this.dependencies.reportFailure(toError(error)));
    }
}
