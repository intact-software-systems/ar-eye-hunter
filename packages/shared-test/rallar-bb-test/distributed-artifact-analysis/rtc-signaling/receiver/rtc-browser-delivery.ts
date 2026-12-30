import { decodeInboundObservation, type BrowserSample } from '../decode-browser-sample.ts';
import type { ServerJoin } from '../join-rtc-api-timing.ts';
import { unique } from '../rtc-answer-timing.ts';

export interface BrowserDelivery {
    readonly recipientAdmittedAtEpochMs: number | null;
    readonly recipientExpiredAtEpochMs: number | null;
    readonly recipientClosedAtEpochMs: number | null;
}

// Never compare these timestamps across hosts.
export class RtcBrowserDelivery {
    private readonly admissions = new Map<string, number[]>();
    private readonly expirations = new Map<string, number[]>();
    private readonly sessions = new Map<string, Set<string>>();
    private readonly scopes = new Map<string, Set<string>>();
    private readonly closes = new Map<string, number[]>();

    record(sample: BrowserSample): void {
        const { agentId, topic, data, atEpochMs, lifecycleSession, connection } = sample;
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
        for (const [key, join] of joins) {
            if (!join) {
                continue;
            }
            const agent = resolveSessionAgent(agents, join.target);
            const route = JSON.stringify([agent, key]);
            join.message.browser = {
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
}

export function resolveSessionAgent(agents: ReadonlyMap<string, Set<string>>, session: string): string | null {
    return unique([...(agents.get(session) ?? [])]);
}
