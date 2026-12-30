import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

import type {
    AdminOperationsRealtimeResponse,
    AdminOperationsReplicaLinks
} from '@shared/api/admin-operations-types.ts';

import type { ManagedApiServerPlan } from '../../managed-api/with-managed-api-server-plans.mts';
import { ApiV1RtcTopologyProofApi, type ProofSession } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';

const POLL_MS = 25;

export namespace ManagedAdminRealtimeReader {
    export type Process = Pick<ManagedApiServerPlan, 'baseUrl' | 'port'>;
}

/** Reads what each managed process says of itself to an admin. */
export class ManagedAdminRealtimeReader {
    readonly #api = new ApiV1RtcTopologyProofApi({
        alice: { username: 'alice', password: 'secret' },
        bob: { username: 'bob', password: 'secret' },
        admin: { username: 'admin', password: 'admin' }
    });
    readonly #admins = new Map<string, ProofSession>();

    async read(plan: ManagedAdminRealtimeReader.Process): Promise<AdminOperationsRealtimeResponse> {
        const session = await this.#admin(plan);
        const response = await fetch(`${plan.baseUrl}/api/admin/operations/realtime`, {
            headers: { Authorization: `Bearer ${session.accessToken}`, 'x-client-id': session.clientId }
        });
        assert.equal(response.status, 200, `admin realtime read of ${plan.baseUrl}`);
        return await response.json();
    }

    /** Answers how long it took until every process's read matched; the logins it needs are made before. */
    async waitUntil(
        plans: readonly ManagedAdminRealtimeReader.Process[],
        matches: (read: AdminOperationsRealtimeResponse) => boolean,
        withinMs: number
    ): Promise<number> {
        await Promise.all(plans.map((plan) => this.#admin(plan)));
        const startedAt = performance.now();
        for (;;) {
            const reads = await Promise.all(plans.map((plan) => this.read(plan)));
            const elapsedMs = performance.now() - startedAt;
            if (reads.every(matches)) {
                return Math.round(elapsedMs);
            }
            assert.ok(
                elapsedMs < withinMs,
                `the processes did not match within ${withinMs} ms: ${
                    JSON.stringify(reads.map(({ replicaLinks, rtcSignals }) => ({ replicaLinks, rtcSignals })))
                }`
            );
            await sleep(POLL_MS);
        }
    }

    /** One admin login per process, made before a wait is timed: a login derives a password, which is slow. */
    async #admin(plan: ManagedAdminRealtimeReader.Process): Promise<ProofSession> {
        const known = this.#admins.get(plan.baseUrl);
        if (known !== undefined) {
            return known;
        }
        const session = await this.#api.login({
            label: `admin-${plan.port}`,
            principal: 'admin',
            apiBaseUrl: plan.baseUrl,
            wsBaseUrl: plan.baseUrl.replace(/^http/u, 'ws')
        });
        this.#admins.set(plan.baseUrl, session);
        return session;
    }
}

export function countUpReplicaLinks({ links }: AdminOperationsReplicaLinks): number {
    return links.filter((link) => link.status === 'up').length;
}
