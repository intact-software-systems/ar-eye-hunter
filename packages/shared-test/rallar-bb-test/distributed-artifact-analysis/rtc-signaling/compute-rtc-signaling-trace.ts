import { isApiJsonObject, type ApiJsonObject } from '../../../../shared/api/api-json-value.ts';
import { ALM_ADMISSION_VERDICTS } from '../../alm/decode-alm-runtime-record.ts';
import { isNonnegativeInteger } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import type { ParsedDistributedArtifactJsonlRow } from '../../distributed-artifact-pipeline.ts';
import { isNonEmptyText, isOneOf } from '../artifact-json-value-guards.ts';
import { decodeBrowserSample, resolveSignalDecision, type BrowserSample } from './decode-browser-sample.ts';
import {
    joinRtcApiTiming,
    toMessageKey,
    type Message,
    type Observation,
    type ServerJoin
} from './join-rtc-api-timing.ts';

export interface RtcSignalingTraceInput {
    readonly runId: string;
    readonly events: readonly ParsedDistributedArtifactJsonlRow[];
    readonly timings: Iterable<ApiJsonObject>;
}

interface Direction {
    readonly messages: Map<string, Message>;
    readonly decisions: Observation[];
}

interface Negotiation {
    readonly offerer: string;
    readonly answerer: string;
    readonly offer: Direction;
    readonly answer: Direction;
}

interface BrowserEvidence {
    readonly agents: Map<string, Set<string>>;
    readonly layouts: Map<string, number>;
    readonly negotiations: Map<string, Negotiation>;
    readonly pairs: Map<string, readonly string[]>;
}

interface SignalDirection {
    readonly messages: readonly Message[];
    readonly decisions: readonly Observation[];
}

interface TracedNegotiation {
    readonly offerer: string | null;
    readonly answerer: string | null;
    readonly offer: SignalDirection;
    readonly answer: SignalDirection;
}

export interface RtcSignalingTrace {
    readonly malformedRows: number;
    readonly availableServerRows: number;
    readonly matchedServerRows: number;
    readonly ambiguousMessages: number;
    readonly negotiations: readonly TracedNegotiation[];
    readonly pairsWithoutSignals: readonly (readonly (string | null)[])[];
}

export function computeRtcSignalingTrace(input: RtcSignalingTraceInput): RtcSignalingTrace {
    const evidence: BrowserEvidence = {
        agents: new Map(),
        layouts: new Map(),
        negotiations: new Map(),
        pairs: new Map()
    };
    let malformedRows = 0;
    for (const line of input.events) {
        const sample = decodeBrowserSample(line, input.runId);
        if (sample === undefined) {
            malformedRows++;
            continue;
        }
        if (sample) {
            recordBrowserSample(evidence, sample);
        }
    }
    const joins = indexMessages(evidence);
    const negotiations = Array.from(evidence.negotiations.values(), (exchange) => ({
        offerer: resolveAgent(evidence, exchange.offerer),
        answerer: resolveAgent(evidence, exchange.answerer),
        offer: toDirection(exchange.offer),
        answer: toDirection(exchange.answer)
    }));
    const pairsWithoutSignals = Array.from(
        evidence.pairs.values(),
        (pair) => pair.map((session) => resolveAgent(evidence, session))
    );
    return {
        malformedRows,
        ...joinRtcApiTiming(joins, input.timings),
        ambiguousMessages: [...joins.values()].filter((entry) => !entry).length,
        negotiations,
        pairsWithoutSignals
    };
}

function recordBrowserSample(evidence: BrowserEvidence, sample: BrowserSample): void {
    const { agentId, topic, data } = sample;
    if (
        topic === 'rallar.browser.formation.layout' && data.kind === 'layoutAccepted' &&
        isApiJsonObject(data.identity) && isNonnegativeInteger(data.identity.version)
    ) {
        evidence.layouts.set(agentId, data.identity.version);
    }
    if (
        topic === 'rallar.browser.rtc.lifecycle' && isApiJsonObject(data.status) &&
        isNonEmptyText(data.status.sessionId)
    ) {
        const local = data.status.sessionId;
        recordAgent(evidence, local, agentId);
        if (data.kind === 'peer-created' && isNonEmptyText(data.peerId)) {
            const pair = [local, data.peerId].sort();
            evidence.pairs.set(JSON.stringify(pair), pair);
        }
    }
    if (topic === 'rallar.browser.rtc.signaling_diagnostics') {
        recordSignal(evidence, sample);
    }
}

function recordAgent(evidence: BrowserEvidence, session: string, agentId: string): void {
    const agents = evidence.agents.get(session) ?? new Set<string>();
    agents.add(agentId);
    evidence.agents.set(session, agents);
}

function resolveAgent(evidence: BrowserEvidence, session: string): string | null {
    const agents = evidence.agents.get(session);
    return agents?.size === 1 ? [...agents][0] : null;
}

function recordSignal(evidence: BrowserEvidence, sample: BrowserSample): void {
    const { data, agentId, atEpochMs } = sample;
    const { localSessionId: local, peerSessionId: peer, signalType, offerId, kind, disposition } = data;
    if (
        !isNonEmptyText(local) || !isNonEmptyText(peer) || local === peer || !isNonEmptyText(offerId) ||
        (signalType !== 'Offer' && signalType !== 'Answer')
    ) {
        return;
    }
    const sending = kind === 'signal-transport' && disposition !== 'receipt';
    const [source, target] = sending ? [local, peer] : [peer, local];
    const [offerer, answerer] = signalType === 'Offer' ? [source, target] : [target, source];
    const key = JSON.stringify([offerer, answerer, offerId]);
    const exchange: Negotiation = evidence.negotiations.get(key) ?? {
        offerer,
        answerer,
        offer: { messages: new Map(), decisions: [] },
        answer: { messages: new Map(), decisions: [] }
    };
    const direction = signalType === 'Offer' ? exchange.offer : exchange.answer;
    const layoutVersion = evidence.layouts.get(agentId);
    if (kind === 'signal-transport') {
        const messageKey = toMessageKey(data);
        const stage = resolveTransportStage(data);
        if (!stage || !messageKey || data.senderId !== source || !isNonnegativeInteger(data.connectionGeneration)) {
            return;
        }
        const message: Message = direction.messages.get(messageKey) ?? { transport: [], server: [] };
        message.transport.push({
            source: kind,
            stage,
            atEpochMs,
            layoutVersion,
            generation: data.connectionGeneration
        });
        direction.messages.set(messageKey, message);
    }
    else {
        const decision = resolveSignalDecision(data);
        if (!decision) {
            return;
        }
        direction.decisions.push({ ...decision, atEpochMs, layoutVersion });
    }
    recordAgent(evidence, local, agentId);
    evidence.negotiations.set(key, exchange);
}

function resolveTransportStage({ disposition, admission }: ApiJsonObject): string | undefined {
    if (disposition === 'admission') {
        return isOneOf(admission, ALM_ADMISSION_VERDICTS) ? admission : undefined;
    }
    return isOneOf(disposition, ['submission', 'receipt', 'submission-error']) ? disposition : undefined;
}

function indexMessages(evidence: BrowserEvidence) {
    const joins = new Map<string, ServerJoin | null>();
    for (const { offerer, answerer, offer, answer } of evidence.negotiations.values()) {
        evidence.pairs.delete(JSON.stringify([offerer, answerer].sort()));
        for (const [direction, target] of [[offer, answerer], [answer, offerer]] as const) {
            for (const [key, message] of direction.messages) {
                joins.set(key, joins.has(key) ? null : { message, target });
            }
        }
    }
    return joins;
}

function toDirection(direction: Direction): SignalDirection {
    return { messages: [...direction.messages.values()], decisions: direction.decisions };
}
