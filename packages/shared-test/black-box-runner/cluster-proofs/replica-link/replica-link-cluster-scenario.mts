import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import postgres from 'postgres';

import type {
    AdminOperationsRealtimeResponse,
    AdminOperationsReplicaLinks
} from '@shared/api/admin-operations-types.ts';

import type { ManagedApiServerPlan } from '../../managed-api/with-managed-api-server-plans.mts';
import { ApiV1RtcTopologyProofApi, type ProofSession } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import type { ManagedClusterProof } from '../run-managed-cluster-proof.mts';

/** Every process must list two links up within this long of the newest process's registration. */
const LINKED_WITHIN_MS = 2_000;
/** A process the test starts reports ready some time after it registered; the read waits no longer than this. */
const READ_WITHIN_MS = 5_000;
/** A killed process's lease row keeps it a peer until the lease expires: the default lease, and room to read it. */
const GONE_WITHIN_MS = 120_000 + 10_000;
const RESTARTS = 10;
const POLL_MS = 25;

interface LinkRead {
    readonly generatedAtEpochMs: number;
    readonly links: AdminOperationsReplicaLinks;
}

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
    readonly #sql: ReturnType<typeof postgres>;

    constructor(input: ManagedClusterProof.ScenarioInput) {
        this.#input = input;
        this.#sql = postgres(input.databaseUrl, { max: 1 });
    }

    async run(): Promise<void> {
        try {
            await this.#run();
        }
        finally {
            await this.#sql.end();
        }
    }

    async #run(): Promise<void> {
        const { plans, controls, artifactDir } = this.#input;
        const tertiary = plans[2]!;
        const linkedAfterRegistrationMs = [await this.#readLinkedAfterRegistrationMs(plans)];

        for (let restart = 0; restart < RESTARTS; restart += 1) {
            await controls.stop(tertiary.port, 'graceful');
            await controls.restart(tertiary.port, {
                ...tertiary,
                logPath: join(artifactDir, `api-v1-server-tertiary-restart-${restart}.log`)
            });
            linkedAfterRegistrationMs.push(await this.#readLinkedAfterRegistrationMs(plans));
        }

        const survivors = plans.slice(0, 2);
        const killedAt = performance.now();
        await controls.stop(tertiary.port, 'crash');
        const downAfterKillMs = await this.#waitUntil(survivors, (links) => countUp(links) === 1, LINKED_WITHIN_MS);
        await this.#waitUntil(survivors, (links) => links.links.length === 1, GONE_WITHIN_MS);
        const goneAfterKillMs = Math.round(performance.now() - killedAt);

        await controls.restart(tertiary.port, {
            ...tertiary,
            logPath: join(artifactDir, 'api-v1-server-tertiary-after-kill.log')
        });
        linkedAfterRegistrationMs.push(await this.#readLinkedAfterRegistrationMs(plans));

        const refusals = await Promise.all(plans.map(async (plan) => (await this.#readLinks(plan)).links.refusals));
        const result = {
            boundMs: LINKED_WITHIN_MS,
            linkedAfterRegistrationMs,
            marginMs: LINKED_WITHIN_MS - Math.max(...linkedAfterRegistrationMs),
            downAfterKillMs,
            goneAfterKillMs,
            refusals
        };
        await writeFile(join(artifactDir, 'replica-link-cluster-result.json'), JSON.stringify(result, null, 2));
        console.log(JSON.stringify(result));
    }

    /**
     * Waits until every process lists two links up, then answers how long after the newest process registered
     * the last of those links came up: each read says when it was made and for how long each link has been up.
     * The row of a process that stopped keeps it a peer, down, until its lease expires, so a list can be longer.
     */
    async #readLinkedAfterRegistrationMs(plans: readonly ManagedApiServerPlan[]): Promise<number> {
        await this.#waitUntil(plans, (links) => links.mode === 'mutual-tls' && countUp(links) === 2, READ_WITHIN_MS);
        const reads = await Promise.all(plans.map((plan) => this.#readLinks(plan)));
        const [newest] = await this.#sql<{ registered_at_ms: string; }[]>`
            select (extract(epoch from max(created_at)) * 1000)::text as registered_at_ms
            from rtc_topology_delivery_stream
        `;
        const lastLinkUpAtMs = Math.max(
            ...reads.flatMap((read) =>
                read.links.links
                    .filter((link) => link.status === 'up')
                    .map((link) => read.generatedAtEpochMs - link.forMs)
            )
        );
        const afterRegistrationMs = Math.round(lastLinkUpAtMs - Number(newest!.registered_at_ms));
        assert.ok(
            afterRegistrationMs < LINKED_WITHIN_MS,
            `the last link came up ${afterRegistrationMs} ms after the newest registration, bound ${LINKED_WITHIN_MS} ms`
        );
        return afterRegistrationMs;
    }

    async #waitUntil(
        plans: readonly ManagedApiServerPlan[],
        matches: (links: AdminOperationsReplicaLinks) => boolean,
        withinMs: number
    ): Promise<number> {
        await Promise.all(plans.map((plan) => this.#admin(plan)));
        const startedAt = performance.now();
        for (;;) {
            const reads = await Promise.all(plans.map((plan) => this.#readLinks(plan)));
            const elapsedMs = performance.now() - startedAt;
            if (reads.every((read) => matches(read.links))) {
                return Math.round(elapsedMs);
            }
            assert.ok(
                elapsedMs < withinMs,
                `replica links did not match within ${withinMs} ms: ${JSON.stringify(reads)}`
            );
            await Bun.sleep(POLL_MS);
        }
    }

    async #readLinks(plan: ManagedApiServerPlan): Promise<LinkRead> {
        const session = await this.#admin(plan);
        const response = await fetch(`${plan.baseUrl}/api/admin/operations/realtime`, {
            headers: { Authorization: `Bearer ${session.accessToken}`, 'x-client-id': session.clientId }
        });
        assert.equal(response.status, 200, `admin realtime read of ${plan.baseUrl}`);
        const body: AdminOperationsRealtimeResponse = await response.json();
        return { generatedAtEpochMs: body.generatedAtEpochMs, links: body.replicaLinks };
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

function countUp(links: AdminOperationsReplicaLinks): number {
    return links.links.filter((link) => link.status === 'up').length;
}
