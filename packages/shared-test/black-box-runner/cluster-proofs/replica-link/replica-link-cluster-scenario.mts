import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import postgres from 'postgres';

import type { AdminOperationsReplicaLinks } from '@shared/api/admin-operations-types.ts';

import type { ManagedApiServerPlan } from '../../managed-api/with-managed-api-server-plans.mts';
import type { ManagedClusterProof } from '../run-managed-cluster-proof.mts';
import { countUpReplicaLinks, ManagedAdminRealtimeReader } from './managed-admin-realtime-reader.mts';

/** Every process must list two links up within this long of the newest process's registration. */
const LINKED_WITHIN_MS = 2_000;
/** A process the test starts reports ready some time after it registered; the read waits no longer than this. */
const READ_WITHIN_MS = 5_000;
/** A killed process's lease row keeps it a peer until the lease expires: the default lease, and room to read it. */
const GONE_WITHIN_MS = 120_000 + 10_000;
const RESTARTS = 10;

/**
 * Three API processes with replica links configured: each lists the other two up; a killed one is seen down at
 * once and leaves the lists when its lease expires; a restarted one, which has a new stream id, is linked again.
 */
export class ReplicaLinkClusterScenario {
    readonly #input: ManagedClusterProof.ScenarioInput;
    readonly #realtime = new ManagedAdminRealtimeReader();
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
        const downAfterKillMs = await this.#waitUntil(
            survivors,
            (links) => countUpReplicaLinks(links) === 1,
            LINKED_WITHIN_MS
        );
        await this.#waitUntil(survivors, (links) => links.links.length === 1, GONE_WITHIN_MS);
        const goneAfterKillMs = Math.round(performance.now() - killedAt);

        await controls.restart(tertiary.port, {
            ...tertiary,
            logPath: join(artifactDir, 'api-v1-server-tertiary-after-kill.log')
        });
        linkedAfterRegistrationMs.push(await this.#readLinkedAfterRegistrationMs(plans));

        const refusals = await Promise.all(
            plans.map(async (plan) => (await this.#realtime.read(plan)).replicaLinks.refusals)
        );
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
        await this.#waitUntil(
            plans,
            (links) => links.mode === 'mutual-tls' && countUpReplicaLinks(links) === 2,
            READ_WITHIN_MS
        );
        const reads = await Promise.all(plans.map((plan) => this.#realtime.read(plan)));
        const [newest] = await this.#sql<{ registered_at_ms: string; }[]>`
            select (extract(epoch from max(created_at)) * 1000)::text as registered_at_ms
            from rtc_topology_delivery_stream
        `;
        const lastLinkUpAtMs = Math.max(
            ...reads.flatMap((read) =>
                read.replicaLinks.links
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
        return await this.#realtime.waitUntil(plans, (read) => matches(read.replicaLinks), withinMs);
    }
}
