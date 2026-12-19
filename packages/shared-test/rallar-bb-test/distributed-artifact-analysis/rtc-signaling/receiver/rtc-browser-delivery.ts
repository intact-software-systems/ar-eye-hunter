import { toALOutboundEffectId } from '../../../../../shared/alm/outbound/to-al-outbound-effect-id.ts';
import { AppTopics } from '../../../../../shared/api/api-config.ts';
import {
    isApiJsonObject,
    type ApiJsonObject,
    type ApiJsonValue
} from '../../../../../shared/api/api-json-value.ts';
import { isNonnegativeNumber } from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { isNonEmptyText } from '../../artifact-json-value-guards.ts';
import { decodeInboundObservation, type BrowserSample } from '../decode-browser-sample.ts';
import { toMessageKey, type ServerJoin } from '../join-rtc-api-timing.ts';
import { unique } from '../rtc-answer-timing.ts';

interface SendEffect {
    readonly startedAtMs: number;
    readonly durationMs: number;
}

export interface BrowserDelivery {
    readonly completedSendEffects: readonly SendEffect[];
    readonly recipientAdmittedAtEpochMs: number | null;
    readonly recipientExpiredAtEpochMs: number | null;
    readonly recipientClosedAtEpochMs: number | null;
}

interface SendAttempt {
    readonly agentId: string;
    readonly messages: Map<string, string>;
    readonly effects: SendEffect[];
}

// A completed send-prepared effect can also mean a guard suppressed the frame.
// Keep it separate from API ingress and never compare timestamps across hosts.
export class RtcBrowserDelivery {
    private readonly attempts = new Map<string, SendAttempt>();
    private readonly admissions = new Map<string, number[]>();
    private readonly expirations = new Map<string, number[]>();
    private readonly sessions = new Map<string, Set<string>>();
    private readonly scopes = new Map<string, Set<string>>();
    private readonly closes = new Map<string, number[]>();

    record(sample: BrowserSample): void {
        const { agentId, topic, data, atEpochMs, lifecycleSession, connection } = sample;
        if (topic === 'rallar.browser.alm.outbound_diagnostics') {
            return this.recordOutbound(agentId, data);
        }
        if (topic === 'rallar.browser.alm.inbound_diagnostics') {
            const observation = decodeInboundObservation(agentId, data);
            if (!observation || observation.kind === 'returned' || !observation.message) {
                return;
            }
            const key = JSON.stringify([agentId, observation.message]);
            const observations = observation.kind === 'admitted' ? this.admissions : this.expirations;
            observations.set(key, [...(observations.get(key) ?? []), atEpochMs]);
            return;
        }
        if (connection) {
            const scope = JSON.stringify([agentId, connection]);
            if (lifecycleSession) {
                const sessions = this.sessions.get(scope) ?? new Set<string>();
                this.sessions.set(scope, sessions.add(lifecycleSession));
                const scopes = this.scopes.get(lifecycleSession) ?? new Set<string>();
                this.scopes.set(lifecycleSession, scopes.add(scope));
            }
            else if (
                topic === 'rallar.browser.closed' && data.connection === connection && data.disconnected === true &&
                data.status === 'closed'
            ) {
                this.closes.set(scope, [...(this.closes.get(scope) ?? []), atEpochMs]);
            }
        }
    }

    attach(joins: ReadonlyMap<string, ServerJoin | null>, agents: ReadonlyMap<string, Set<string>>): void {
        const effects = new Map<string, SendEffect[]>();
        for (const attempt of this.attempts.values()) {
            const message = unique([...attempt.messages]);
            if (!message) {
                continue;
            }
            const [key, session] = message;
            if (resolveSessionAgent(agents, session) === attempt.agentId) {
                effects.set(key, attempt.effects);
            }
        }
        for (const [key, join] of joins) {
            if (!join) {
                continue;
            }
            const agent = resolveSessionAgent(agents, join.target);
            const route = JSON.stringify([agent, key]);
            join.message.browser = {
                completedSendEffects: effects.get(key) ?? [],
                recipientAdmittedAtEpochMs: unique(this.admissions.get(route) ?? []),
                recipientExpiredAtEpochMs: unique(this.expirations.get(route) ?? []),
                recipientClosedAtEpochMs: this.resolveClose(agent, join.target)
            };
        }
    }

    private resolveClose(agent: string | null, session: string): number | null {
        const scope = unique([...(this.scopes.get(session) ?? [])]);
        if (!agent || !scope || this.sessions.get(scope)?.size !== 1) {
            return null;
        }
        return unique(this.closes.get(scope) ?? []);
    }

    private recordOutbound(agentId: string, data: ApiJsonObject): void {
        if (
            data.kind === 'commit-phases' && data.commitOutcome === 'committed' &&
            data.typeId === AppTopics.rtcSignaling
        ) {
            const key = toMessageKey(data);
            if (key && isNonEmptyText(data.senderId) && isNonEmptyText(data.msgId) && !/\p{Cs}/u.test(data.msgId)) {
                this.attempt(agentId, toALOutboundEffectId(['send', data.msgId])).messages.set(key, data.senderId);
            }
        }
        if (data.kind !== 'effect-drain' || !Array.isArray(data.claims)) {
            return;
        }
        for (const claim of data.claims) {
            const send = decodeSend(claim);
            if (send) {
                this.attempt(agentId, send.prefix).effects.push(send.effect);
            }
        }
    }

    private attempt(agentId: string, prefix: string): SendAttempt {
        const key = JSON.stringify([agentId, prefix]);
        const attempt = this.attempts.get(key) ?? { agentId, messages: new Map<string, string>(), effects: [] };
        this.attempts.set(key, attempt);
        return attempt;
    }
}

export function resolveSessionAgent(agents: ReadonlyMap<string, Set<string>>, session: string): string | null {
    return unique([...(agents.get(session) ?? [])]);
}

function decodeSend(claim: ApiJsonValue) {
    if (!isApiJsonObject(claim) || claim.payloadKind !== 'send-prepared' || claim.outcome !== 'completed') {
        return;
    }
    const { effectId, startedAtMs, durationMs } = claim;
    if (!isNonEmptyText(effectId) || !isNonnegativeNumber(startedAtMs) || !isNonnegativeNumber(durationMs)) {
        return;
    }
    // The attempt identity and copy fingerprint can contain escaped colons.
    const match = /^(send:[^:]+):(?:immediate|dequeue):[^:]+:\d+:[^:]+$/.exec(effectId);
    if (match) {
        return { prefix: match[1], effect: { startedAtMs, durationMs } };
    }
}
