import { isApiJsonObject } from '../../../../../shared/api/api-json-value.ts';
import type { Negotiation, RtcSignalingTrace } from '../compute-rtc-signaling-trace.ts';
import type { BrowserSample } from '../decode-browser-sample.ts';
import { activeLifetime, connectionId, unique, type Lifetime } from '../rtc-answer-timing.ts';
import { RtcInboundTimeline } from './rtc-inbound-timeline.ts';

export interface AnswerReceiver {
    readonly inbound: NonNullable<ReturnType<RtcInboundTimeline['measure']>>['inbound'] | null;
    readonly negotiationIndex: number;
    readonly offerGeneration: number | null;
    readonly answerGeneration: number;
    readonly submittedAtEpochMs: number;
    readonly receiverConsumerReturnedAtEpochMs: number | null;
    readonly receiverAdmittedAtEpochMs: number | null;
    readonly receivedAtEpochMs: number | null;
    readonly answererRetiringAtEpochMs: number | null;
    readonly receiverCreatedAtEpochMs: number | null;
    readonly receiverRetiringAtEpochMs: number | null;
    readonly receiverCleanupAtEpochMs: number | null;
    readonly expiresAtMs: number | null;
    readonly dequeuedAtEpochMs: number | null;
    readonly socketSendObservedAtEpochMs: number | null;
    readonly publishedAtEpochMs: number | null;
    readonly noLocalSocketCount: number;
    readonly outcome: string;
}

export class RtcAnswerReceivers {
    private readonly timelines = new Map<string, RtcInboundTimeline>();
    private readonly connections = new Map<string, Set<string>>();
    private readonly cleanup = new Map<string, number[]>();
    private readonly lifetimes = new Map<string, Map<string, Lifetime>>();
    private readonly claims: ReadonlyMap<string, string> | undefined;

    constructor(claims: ReadonlyMap<string, string> | undefined) {
        this.claims = claims;
    }

    record({ lifecycleSession, agentId, topic, data, atEpochMs, connection: scope }: BrowserSample): void {
        if (topic === 'rallar.browser.alm.inbound_diagnostics' || topic === 'rallar.browser.state-read') {
            const timeline = this.timelines.get(agentId) ?? new RtcInboundTimeline(agentId, this.claims?.get(agentId));
            timeline.record(topic, data, atEpochMs);
            this.timelines.set(agentId, timeline);
            return;
        }
        if (scope && lifecycleSession) {
            const key = JSON.stringify([agentId, lifecycleSession]);
            const connections = this.connections.get(key) ?? new Set<string>();
            connections.add(scope);
            this.connections.set(key, connections);
            return;
        }
        if (scope && topic === 'rallar.browser.cleanup.started') {
            const key = JSON.stringify([agentId, scope]);
            const observations = this.cleanup.get(key) ?? [];
            observations.push(atEpochMs);
            this.cleanup.set(key, observations);
            return;
        }
        const { localSessionId, peerSessionId, native, action } = data;
        if (
            topic !== 'rallar.browser.rtc.signaling_diagnostics' || data.kind !== 'native-lifetime' ||
            !isApiJsonObject(native) || (action !== 'created' && action !== 'retiring')
        ) {
            return;
        }
        const connection = connectionId(native.identity);
        if (!connection) {
            return;
        }
        const key = JSON.stringify([agentId, localSessionId, peerSessionId, scope]);
        const pair = this.lifetimes.get(key) ?? new Map<string, Lifetime>();
        const lifetime = pair.get(connection) ?? { created: [], retiring: [] };
        lifetime[action].push(atEpochMs);
        pair.set(connection, lifetime);
        this.lifetimes.set(key, pair);
    }

    // Only co-clocked artifacts support comparing these timestamps across processes.
    measure(
        negotiationIndex: number,
        exchange: RtcSignalingTrace['negotiations'][number],
        sessions: Negotiation
    ): AnswerReceiver | null {
        const { offerer, answerTiming, offer, answer } = exchange;
        if (!answerTiming || !offerer) {
            return null;
        }
        const submission = unique(
            offer.messages.flatMap((m) => m.transport.filter((row) => row.stage === 'submission'))
        );
        const connections = this.connections.get(JSON.stringify([offerer, sessions.offerer])) ?? new Set<string>();
        const scope = submission ? sessions.offerConnection ?? unique([...connections]) : null;
        const cleanup = scope ? unique(this.cleanup.get(JSON.stringify([offerer, scope])) ?? []) : null;
        const lifetime = submission && scope
            ? this.activeAt([offerer, sessions.offerer, sessions.answerer], scope, connections, submission.atEpochMs)
            : null;
        const [message] = sessions.answer.messages.keys();
        const inbound = this.timelines.get(offerer)?.measure(message, cleanup) ?? null;
        const { server, outcome } = answer.messages[0];
        // A queue deadline alone proves neither browser expiry nor eviction.
        const deadlines = new Set(
            server.filter((row) => row.source === 'rtc-signaling-queue').map((row) => row.expiresAtMs)
        );
        const successful = server.filter((row) => row.status === 'ok');
        function observedAt(stage: string): number | null {
            return unique(successful.filter((row) => row.stage === stage))?.atEpochMs ?? null;
        }
        return {
            negotiationIndex,
            offerGeneration: submission && offer.messages.length === 1 &&
                    offer.messages[0].transport.every((row) => row.generation === submission.generation)
                ? submission.generation ?? null
                : null,
            answerGeneration: answerTiming.generation,
            submittedAtEpochMs: answerTiming.submittedAtEpochMs,
            inbound: inbound?.inbound ?? null,
            receiverAdmittedAtEpochMs: inbound?.admittedAtEpochMs ?? null,
            receiverConsumerReturnedAtEpochMs: inbound?.consumerReturnedAtEpochMs ?? null,
            receivedAtEpochMs: answerTiming.receivedAtEpochMs,
            answererRetiringAtEpochMs: answerTiming.answerer?.retiringAtEpochMs ?? null,
            receiverCreatedAtEpochMs: lifetime?.created[0] ?? null,
            receiverRetiringAtEpochMs: lifetime?.retiring[0] ?? null,
            receiverCleanupAtEpochMs: cleanup,
            expiresAtMs: unique([...deadlines]) ?? null,
            dequeuedAtEpochMs: observedAt('dequeued'),
            socketSendObservedAtEpochMs: observedAt('local-send'),
            publishedAtEpochMs: observedAt('cluster-notice'),
            noLocalSocketCount: new Set(
                server.filter((row) => row.stage === 'no-local-socket' && row.receiver !== undefined).map((row) =>
                    row.receiver
                )
            ).size,
            outcome
        };
    }

    // A generation is opaque. It need not equal the setup or creation timestamp.
    private activeAt(
        identity: readonly string[],
        scope: string,
        connections: ReadonlySet<string>,
        at: number
    ): Lifetime | null {
        const scopes: (string | null)[] = [scope];
        if (connections.size === 1 && connections.has(scope)) {
            scopes.push(null);
        }
        const pairs = scopes.flatMap(
            (connection) => [...(this.lifetimes.get(JSON.stringify([...identity, connection]))?.values() ?? [])]
        );
        return activeLifetime(pairs, at);
    }
}
