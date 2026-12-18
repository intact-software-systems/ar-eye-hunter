import { isIdentity } from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { isJsonObject } from '../decode-mixed-rtc-evidence.ts';

import type { NegotiationHistory } from './decode-negotiation-histories.ts';

export interface SignalTransit {
    readonly committed: number;
    readonly matchedAdmissions: number;
    readonly consumerReturns: number;
    readonly ambiguous: number;
}

interface RecordedSignal {
    readonly senders: Set<string>;
    readonly admittedFrom: Set<string>;
    readonly recipients: Set<string>;
    readonly consumers: Set<string>;
}

// ALM carries offers, answers and candidates under the same type. A missing match is
// an observation gap, never proof of a lost signal or a failed application send.
export function computeSignalTransit(
    histories: readonly NegotiationHistory[],
    sessions: ReadonlyMap<string, string>
): SignalTransit {
    const records = new Map<string, RecordedSignal>();
    for (const history of histories) {
        if (history.session && sessions.get(history.session) === history.agentId) {
            recordSignals(history.samples, history.session, records);
        }
    }
    let committed = 0;
    let matchedAdmissions = 0;
    let consumerReturns = 0;
    let ambiguous = 0;
    for (const { senders, admittedFrom, consumers, recipients } of records.values()) {
        if (!senders.size) {
            continue;
        }
        committed++;
        if (senders.size !== 1 || admittedFrom.size > 1 || recipients.size > 1) {
            ambiguous++;
            continue;
        }
        const [sender] = senders;
        const [receiver] = recipients;
        if (!admittedFrom.has(sender) || receiver === sender) {
            continue;
        }
        matchedAdmissions++;
        if (consumers.has(receiver)) {
            consumerReturns++;
        }
    }
    return { committed, matchedAdmissions, consumerReturns, ambiguous };
}

function recordSignals(
    samples: NegotiationHistory['samples'],
    session: string,
    records: Map<string, RecordedSignal>
): void {
    for (const { event, payload } of samples) {
        const data = payload.data;
        if (
            event.kind !== 'diagnostic' || !isJsonObject(data) || data.typeId !== 'rtc-signaling' ||
            !isIdentity(data.msgId) || !isIdentity(data.traceId) || !isIdentity(data.corrId)
        ) {
            continue;
        }
        const key = JSON.stringify([data.msgId, data.traceId, data.corrId]);
        const record = records.get(key) ??
            {
                recipients: new Set<string>(),
                senders: new Set<string>(),
                admittedFrom: new Set<string>(),
                consumers: new Set<string>()
            };
        records.set(key, record);
        if (
            event.topic === 'rallar.browser.alm.outbound_diagnostics' && data.kind === 'commit-phases' &&
            data.origin === 'send' && data.commitOutcome === 'committed' && data.senderId === session
        ) {
            record.senders.add(session);
        }
        if (event.topic !== 'rallar.browser.alm.inbound_diagnostics') {
            continue;
        }
        if (
            data.kind === 'admission-outcome' && data.outcome === 'committed' && data.reason === 'admitted' &&
            isIdentity(data.fromPeerId)
        ) {
            record.recipients.add(session);
            record.admittedFrom.add(data.fromPeerId);
        }
        if (data.kind === 'consumer-invocation' && data.outcome === 'returned') {
            record.consumers.add(session);
        }
    }
}
