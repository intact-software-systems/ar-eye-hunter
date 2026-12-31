import type { ApiJsonObject } from '../../../../shared/api/api-json-value.ts';
import type { QRtcSignalingType } from '../../../../shared/webrtc/qrtc-signaling-contracts.ts';
import type { ParsedDistributedArtifactJsonlRow } from '../../distributed-artifact-pipeline.ts';
import { isNonEmptyText } from '../artifact-json-value-guards.ts';
import { computeSignalSummary, type SignalSummary } from './compute-signal-summary.ts';
import {
    decodeBrowserSample,
    decodeTransport,
    isAnswerDescription,
    resolveSignalDecision,
    type BrowserSample
} from './decode-browser-sample.ts';
import {
    joinRtcApiTiming,
    summarizeSignal,
    type Message,
    type Observation,
    type ServerJoin,
    type TracedMessage
} from './join-rtc-api-timing.ts';
import { traceEndpointGenerations, type EndpointGenerations } from './receiver/endpoint-generations.ts';
import { RtcAnswerReceivers, type AnswerReceiver } from './receiver/rtc-answer-receivers.ts';
import { resolveSessionAgent, RtcBrowserDelivery } from './receiver/rtc-browser-delivery.ts';
import type { SignalInbox } from './receiver/rtc-inbound-timeline.ts';
import { RtcAnswerTiming, type AnswerTiming } from './rtc-answer-timing.ts';
import { RtcIceApplications, type IceApplications } from './rtc-ice-applications.ts';

export interface RtcSignalingTraceInput {
    readonly runId: string;
    readonly events: readonly ParsedDistributedArtifactJsonlRow[];
    readonly timings: Iterable<ApiJsonObject>;
    readonly browserClaims?: ReadonlyMap<string, string>;
}

interface Direction {
    readonly messages: Map<string, Message>;
    readonly decisions: Observation[];
}

export interface Negotiation {
    offerConnection: string | null;
    readonly descriptions: BrowserSample[];
    readonly offerer: string;
    readonly answerer: string;
    readonly offer: Direction;
    readonly answer: Direction;
}

interface BrowserEvidence {
    readonly iceApplications: RtcIceApplications;
    readonly answerTiming: RtcAnswerTiming;
    readonly agents: Map<string, Set<string>>;
    readonly layouts: Map<string, number>;
    readonly negotiations: Map<string, Negotiation>;
    readonly pairs: Map<string, readonly string[]>;
}

interface SignalDirection {
    readonly messages: readonly TracedMessage[];
    readonly decisions: readonly Observation[];
}

interface TracedNegotiation {
    readonly answerTiming: AnswerTiming | null;
    readonly offerer: string | null;
    readonly answerer: string | null;
    readonly offer: SignalDirection;
    readonly answer: SignalDirection;
}

interface TracedIceCandidate extends TracedMessage {
    readonly sender: string | null;
    readonly recipient: string | null;
    readonly generation: number;
}

export interface RtcSignalingTrace {
    readonly iceApplications: readonly IceApplications[];
    readonly endpointGenerations: readonly EndpointGenerations[];
    readonly answerReceivers: readonly AnswerReceiver[];
    /** One for each page that took a signal in. */
    readonly signalInboxes: readonly SignalInbox[];
    readonly summary: Readonly<Record<QRtcSignalingType, SignalSummary>>;
    readonly iceCandidates: readonly TracedIceCandidate[];
    readonly malformedRows: number;
    readonly availableServerRows: number;
    readonly matchedServerRows: number;
    readonly ambiguousMessages: number;
    readonly negotiations: readonly TracedNegotiation[];
    readonly pairsWithoutSignals: readonly (readonly (string | null)[])[];
}

export function computeRtcSignalingTrace(input: RtcSignalingTraceInput): RtcSignalingTrace {
    const evidence: BrowserEvidence = {
        answerTiming: new RtcAnswerTiming(),
        iceApplications: new RtcIceApplications(),
        agents: new Map(),
        layouts: new Map(),
        negotiations: new Map(),
        pairs: new Map()
    };
    const receivers = new RtcAnswerReceivers(input.browserClaims);
    const delivery = new RtcBrowserDelivery();
    const malformedRows = readBrowserSamples(input, { evidence, receivers, delivery });
    const joins = indexMessages(evidence);
    delivery.attach(joins, evidence.agents);
    const coverage = joinRtcApiTiming(joins, input.timings);
    const exchanges = [...evidence.negotiations.values()];
    const negotiations = exchanges.map((exchange) => ({
        answerTiming: measureAnswer(evidence, exchange, joins),
        offerer: resolveSessionAgent(evidence.agents, exchange.offerer),
        answerer: resolveSessionAgent(evidence.agents, exchange.answerer),
        offer: toDirection(exchange.offer),
        answer: toDirection(exchange.answer)
    }));
    const iceCandidates = traceIceCandidates(evidence);
    const pairsWithoutSignals = Array.from(
        evidence.pairs.values(),
        (pair) => pair.map((session) => resolveSessionAgent(evidence.agents, session))
    );
    const answerReceivers = negotiations.map((exchange, index) => receivers.measure(index, exchange, exchanges[index]))
        .filter((row) => row !== null);
    const endpointGenerations = traceEndpointGenerations(exchanges, negotiations, answerReceivers);
    return {
        malformedRows,
        ...coverage,
        answerReceivers,
        signalInboxes: receivers.readSignalInboxes(),
        endpointGenerations,
        iceApplications: evidence.iceApplications.trace(endpointGenerations, exchanges, negotiations),
        iceCandidates,
        summary: {
            Offer: computeSignalSummary(negotiations.flatMap((exchange) => exchange.offer.messages)),
            Answer: computeSignalSummary(negotiations.flatMap((exchange) => exchange.answer.messages)),
            IceCandidate: computeSignalSummary(iceCandidates)
        },
        ambiguousMessages: [...joins.values()].filter((entry) => !entry).length,
        negotiations,
        pairsWithoutSignals
    };
}

interface BrowserSampleRecords {
    readonly evidence: BrowserEvidence;
    readonly receivers: RtcAnswerReceivers;
    readonly delivery: RtcBrowserDelivery;
}

/** Records every sample of the run and answers how many rows could not be read. */
function readBrowserSamples(input: RtcSignalingTraceInput, records: BrowserSampleRecords): number {
    let malformedRows = 0;
    for (const line of input.events) {
        const sample = decodeBrowserSample(line, input.runId);
        if (sample === undefined) {
            malformedRows++;
            continue;
        }
        if (sample) {
            records.receivers.record(sample);
            records.delivery.record(sample);
            recordBrowserSample(records.evidence, sample);
        }
    }
    return malformedRows;
}

function traceIceCandidates(evidence: BrowserEvidence): readonly TracedIceCandidate[] {
    return Array.from(evidence.iceApplications.candidates.values(), (candidate) => ({
        sender: resolveSessionAgent(evidence.agents, candidate.sender),
        recipient: resolveSessionAgent(evidence.agents, candidate.recipient),
        generation: candidate.generation,
        ...summarizeSignal(candidate.message)
    }));
}

function measureAnswer(
    evidence: BrowserEvidence,
    exchange: Negotiation,
    joins: ReadonlyMap<string, ServerJoin | null>
): AnswerTiming | null {
    const { answer, descriptions, offerer, answerer } = exchange;
    if (
        answer.messages.size !== 1 || !resolveSessionAgent(evidence.agents, offerer) ||
        !resolveSessionAgent(evidence.agents, answerer)
    ) {
        return null;
    }
    const [[key, message]] = answer.messages;
    return joins.get(key) ? evidence.answerTiming.measure(message, descriptions) : null;
}

function recordBrowserSample(evidence: BrowserEvidence, sample: BrowserSample): void {
    const { agentId, topic, data } = sample;
    if (sample.layoutVersion !== null) {
        evidence.layouts.set(agentId, sample.layoutVersion);
    }
    const local = sample.lifecycleSession;
    if (local) {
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

function recordSignal(evidence: BrowserEvidence, sample: BrowserSample): void {
    const { data, agentId, atEpochMs } = sample;
    const { localSessionId: local, peerSessionId: peer, signalType, offerId, kind, disposition } = data;
    if (
        !isNonEmptyText(local) || !isNonEmptyText(peer) || local === peer
    ) {
        return;
    }
    evidence.iceApplications.recordNative(sample);
    evidence.answerTiming.record(sample);
    const sending = kind === 'signal-transport' && disposition !== 'receipt';
    const [source, target] = sending ? [local, peer] : [peer, local];
    const layoutVersion = evidence.layouts.get(agentId);
    const transport = kind === 'signal-transport' ? decodeTransport(sample, source, layoutVersion) : undefined;
    if (signalType === 'IceCandidate' && transport) {
        evidence.iceApplications.recordTransport(source, target, transport);
        recordAgent(evidence, local, agentId);
        return;
    }
    if (!isNonEmptyText(offerId) || (signalType !== 'Offer' && signalType !== 'Answer')) {
        return;
    }
    const [offerer, answerer] = signalType === 'Offer' ? [source, target] : [target, source];
    const key = JSON.stringify([offerer, answerer, offerId]);
    const exchange: Negotiation = evidence.negotiations.get(key) ?? {
        offerConnection: null,
        descriptions: [],
        offerer,
        answerer,
        offer: { messages: new Map(), decisions: [] },
        answer: { messages: new Map(), decisions: [] }
    };
    const direction = signalType === 'Offer' ? exchange.offer : exchange.answer;
    if (transport) {
        if (signalType === 'Offer' && transport.observation.stage === 'submission') {
            exchange.offerConnection = sample.connection;
        }
        const message: Message = direction.messages.get(transport.key) ?? { transport: [], server: [] };
        message.transport.push(transport.observation);
        direction.messages.set(transport.key, message);
    }
    else {
        const decision = resolveSignalDecision(data);
        if (!decision) {
            return;
        }
        if (isAnswerDescription(data)) {
            exchange.descriptions.push(sample);
        }
        direction.decisions.push({ ...decision, atEpochMs, layoutVersion });
    }
    recordAgent(evidence, local, agentId);
    evidence.negotiations.set(key, exchange);
}

function indexMessages(evidence: BrowserEvidence) {
    const joins = new Map<string, ServerJoin | null>();
    function add(key: string, entry: ServerJoin): void {
        joins.set(key, joins.has(key) ? null : entry);
    }
    for (const { key, message, sender, recipient } of evidence.iceApplications.candidates.values()) {
        evidence.pairs.delete(JSON.stringify([sender, recipient].sort()));
        add(key, { message, target: recipient });
    }
    for (const { offerer, answerer, offer, answer } of evidence.negotiations.values()) {
        evidence.pairs.delete(JSON.stringify([offerer, answerer].sort()));
        for (const [direction, target] of [[offer, answerer], [answer, offerer]] as const) {
            for (const [key, message] of direction.messages) {
                add(key, { message, target });
            }
        }
    }
    return joins;
}

function toDirection(direction: Direction): SignalDirection {
    return { messages: Array.from(direction.messages.values(), summarizeSignal), decisions: direction.decisions };
}
