import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { AdminOperationsReplicaLinks } from '@shared/api/admin-operations-types.ts';

import type { ManagedApiServerPlan } from '../../managed-api/with-managed-api-server-plans.mts';
import {
    ApiV1RtcTopologyProofApi,
    requestJson,
    type ProofSession
} from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import type { ManagedClusterProof } from '../run-managed-cluster-proof.mts';

/** Each process must list the others up within this long of the last one reporting ready. */
const LINKED_WITHIN_MS = 2_000;
/** A killed process's lease row keeps it a peer until the lease expires: the default lease, and room to read it. */
const GONE_WITHIN_MS = 120_000 + 10_000;
const RESTARTS = 10;
const POLL_MS = 25;

/**
 * Three API processes with replica links configured: each lists the other two up; a killed one is seen down at
 * once and leaves the lists when its lease expires; a restarted one, which has a new stream id, is linked again.
 */
export class ReplicaLinkClusterScenario {
    readonly #input: ManagedClusterProof.ScenarioInput;
    readonly #api = new ApiV1RtcTopologyProofApi({
        alice: { username: 'alice', password: 'secret' },
        bob: { username: 'bob', password: 'secret' },
        admin: { username: 'admin', password: 'admin' }
    });
    readonly #admins = new Map<string, ProofSession>();

    constructor(input: ManagedClusterProof.ScenarioInput) {
        this.#input = input;
    }

    async run(): Promise<void> {
        const { plans, controls, artifactDir } = this.#input;
        const tertiary = plans[2]!;
        const linkedAfterStartMs = await this.#waitUntilAllLinked(plans, LINKED_WITHIN_MS);

        const linkedAfterRestartMs: number[] = [];
        for (let restart = 0; restart < RESTARTS; restart += 1) {
            await controls.stop(tertiary.port, 'graceful');
            await controls.restart(tertiary.port, {
                ...tertiary,
                logPath: join(artifactDir, `api-v1-server-tertiary-restart-${restart}.log`)
            });
            linkedAfterRestartMs.push(await this.#waitUntilAllLinked(plans, LINKED_WITHIN_MS));
        }

        const survivors = plans.slice(0, 2);
        const killedAt = performance.now();
        await controls.stop(tertiary.port, 'crash');
        const downAfterKillMs = await this.#waitUntil(
            survivors,
            (links) => links.links.filter((link) => link.status === 'up').length === 1,
            LINKED_WITHIN_MS
        );
        await this.#waitUntil(survivors, (links) => links.links.length === 1, GONE_WITHIN_MS);
        const goneAfterKillMs = performance.now() - killedAt;

        await controls.restart(tertiary.port, {
            ...tertiary,
            logPath: join(artifactDir, 'api-v1-server-tertiary-after-kill.log')
        });
        const linkedAfterKillRestartMs = await this.#waitUntilAllLinked(plans, LINKED_WITHIN_MS);

        const refusals = await Promise.all(plans.map(async (plan) => (await this.#readLinks(plan)).refusals));
        const result = {
            boundMs: LINKED_WITHIN_MS,
            linkedAfterStartMs,
            linkedAfterRestartMs,
            downAfterKillMs,
            goneAfterKillMs,
            linkedAfterKillRestartMs,
            refusals
        };
        await writeFile(join(artifactDir, 'replica-link-cluster-result.json'), JSON.stringify(result, null, 2));
        console.log(JSON.stringify(result));
    }

    /**
     * Resolves with the time it took until every process lists two links up. The row of a process that stopped
     * keeps it a peer, down, until its lease expires, so the lists can be longer than two.
     */
    async #waitUntilAllLinked(plans: readonly ManagedApiServerPlan[], withinMs: number): Promise<number> {
        return await this.#waitUntil(
            plans,
            (links) => links.mode === 'mutual-tls' && links.links.filter((link) => link.status === 'up').length === 2,
            withinMs
        );
    }

    async #waitUntil(
        plans: readonly ManagedApiServerPlan[],
        matches: (links: AdminOperationsReplicaLinks) => boolean,
        withinMs: number
    ): Promise<number> {
        const startedAt = performance.now();
        await Promise.all(plans.map((plan) => this.#admin(plan)));
        let last: readonly AdminOperationsReplicaLinks[] = [];
        for (;;) {
            last = await Promise.all(plans.map((plan) => this.#readLinks(plan)));
            const elapsedMs = performance.now() - startedAt;
            if (last.every(matches)) {
                return Math.round(elapsedMs);
            }
            assert.ok(
                elapsedMs < withinMs,
                `replica links did not match within ${withinMs} ms: ${JSON.stringify(last)}`
            );
            await Bun.sleep(POLL_MS);
        }
    }

    async #readLinks(plan: ManagedApiServerPlan): Promise<AdminOperationsReplicaLinks> {
        const body = await requestJson(plan.baseUrl, '/api/admin/operations/realtime', {
            method: 'GET',
            session: await this.#admin(plan)
        });
        return body['replicaLinks'] as unknown as AdminOperationsReplicaLinks;
    }

    /** One admin login per process, made before a wait is timed: a login derives a password, which is slow. */
    async #admin(plan: ManagedApiServerPlan): Promise<ProofSession> {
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
