import { afterAll, afterEach, describe, expect, test } from 'bun:test';

import type { AdminOperationsReplicaLinks } from '@shared/api/admin-operations-types.ts';

import { createApiV1BackgroundTaskLifecycle } from '../../src/composition/api-v1-background-task-lifecycle.ts';
import type { ApiV1Runtime } from '../../src/composition/api-v1-runtime.ts';
import { createApiV1Runtime } from '../../src/composition/create-api-v1-runtime.ts';
import type { PGliteSql } from '../../src/db/pglite-sql-adapter.ts';
import { createRuntimeStateExpiryLifecycle } from '../../src/services/runtime-state-expiry-startup.ts';
import { createApiV1TestPGliteDatabaseLifecycle } from '../db/api-v1-test-pglite-database.ts';
import { waitFor } from '../db/pglite-traced-rallar-test-runtime.ts';
import { readFreePort } from '../runtime/read-free-port.ts';
import { createTestCertificateAuthority } from '../runtime/replica-link-test-certificates.ts';
import { createApiV1RuntimeTestInput, TestNotificationPort } from './api-v1-runtime-test-input.ts';

/** Three hosts on one machine: every 127.0.0.x is the loopback, and each has a certificate that names it alone. */
const HOSTS = ['127.0.0.1', '127.0.0.2', '127.0.0.3'] as const;

const authority = createTestCertificateAuthority();
afterAll(() => authority.remove());

const stops: Array<() => Promise<void> | void> = [];
afterEach(async () => {
    for (const stop of stops.splice(0).reverse()) {
        await stop();
    }
});

interface ComposedProcess {
    readonly streamId: string;
    readonly address: string;
    readonly runtime: ApiV1Runtime;
    stop(): Promise<void>;
}

async function createDatabase(): Promise<PGliteSql> {
    const lifecycle = await createApiV1TestPGliteDatabaseLifecycle();
    stops.push(() => lifecycle.close());
    return lifecycle.database;
}

/** The real runtime of one API process with its links configured, as a process on `host` would compose it. */
function compose(
    database: PGliteSql,
    host: string,
    { port = readFreePort(), streamId }: { readonly port?: number; readonly streamId?: string; } = {}
): ComposedProcess {
    const backgroundTasks = createApiV1BackgroundTaskLifecycle({ runtimeStateExpiry: createRuntimeStateExpiryLifecycle() });
    const address = `wss://${host}:${port}`;
    const defaults = createApiV1RuntimeTestInput(database, backgroundTasks, new TestNotificationPort());
    const input = {
        ...defaults,
        publisherStreamId: streamId ?? defaults.publisherStreamId,
        replicaLink: { listenHostname: host, listenPort: port, advertisedAddress: address, tls: authority.issue([host]) }
    };
    const runtime = createApiV1Runtime(input);
    let stopped: Promise<void> | undefined;
    const stop = () =>
        stopped ??= (async () => {
            await runtime.wsQBoxServerService.dispose();
            await backgroundTasks.stop();
        })();
    stops.push(stop);
    return { streamId: input.publisherStreamId, address, runtime, stop };
}

const linksOf = (process: ComposedProcess): AdminOperationsReplicaLinks['links'] => process.runtime.readReplicaLinks().links;

async function readLinkAddresses(database: PGliteSql): Promise<Record<string, string | null>> {
    const rows = await database<{ stream_id: string; link_address: string | null; }[]>`
        select stream_id::text as stream_id, link_address from rtc_topology_delivery_stream
    `;
    return Object.fromEntries(rows.map((row) => [row.stream_id, row.link_address]));
}

describe('three API processes composed with replica links, on three hosts and one database', () => {
    test('publish their addresses, link up with each other, and say why a link is down when one stops', async () => {
        const database = await createDatabase();
        const fleet = HOSTS.map((host) => compose(database, host));
        await Promise.all(fleet.map((process) => process.runtime.readiness));

        expect(await readLinkAddresses(database)).toEqual(
            Object.fromEntries(fleet.map((process) => [process.streamId, process.address]))
        );
        await waitFor(
            'every process to list its two links up',
            () => Promise.resolve(fleet.every((process) => linksOf(process).filter((link) => link.status === 'up').length === 2) ? true : undefined)
        );
        for (const process of fleet) {
            expect(process.runtime.readReplicaLinks().mode).toBe('mutual-tls');
            expect(linksOf(process).map((link) => link.peerStreamId).sort()).toEqual(
                fleet.filter((other) => other !== process).map((other) => other.streamId).sort()
            );
        }

        const [first, second, third] = fleet;
        await third!.stop();
        const downOf = (process: ComposedProcess) => linksOf(process).find((link) => link.peerStreamId === third!.streamId && link.status === 'down');
        const downs = await waitFor(
            'the two others to list the stopped process down',
            () => Promise.resolve(downOf(first!) !== undefined && downOf(second!) !== undefined ? [downOf(first!)!, downOf(second!)!] : undefined)
        );
        expect(downs.every((down) => down.reason === 'closed-by-peer' || down.reason === 'connect-failed')).toBe(true);
    });
});

describe('an API process composed with replica links whose listener cannot listen', () => {
    test('is not ready, says why, and publishes no address: it writes no lease row', async () => {
        const database = await createDatabase();
        const port = readFreePort();
        const taken = Bun.listen({ hostname: '127.0.0.1', port, socket: { data: () => undefined } });
        stops.push(() => taken.stop(true));

        const process = compose(database, '127.0.0.1', { port });

        await expect(process.runtime.readiness).rejects.toThrow(`The replica link listener could not listen on 127.0.0.1:${port}: `);
        expect(await readLinkAddresses(database)).toEqual({});
    });
});

describe('an API process composed with replica links whose registration fails', () => {
    test('reads no peer and dials none: a process with no lease row of its own holds no link', async () => {
        const database = await createDatabase();
        const [first, other] = [compose(database, '127.0.0.1'), compose(database, '127.0.0.3')];
        await Promise.all([first.runtime.readiness, other.runtime.readiness]);
        await waitFor('the two registered processes to link up', () => Promise.resolve(linksOf(first).some((link) => link.status === 'up') ? true : undefined));

        // A second process that claims the first one's stream id: its registration insert meets the row and throws.
        const unregistered = compose(database, '127.0.0.2', { streamId: first.streamId });
        await expect(unregistered.runtime.readiness).rejects.toThrow();
        // Longer than a peer read and a dial take: unregistered, it must have asked for neither.
        await Bun.sleep(500);

        expect(linksOf(unregistered)).toEqual([]);
        expect(linksOf(other).map((link) => link.peerStreamId)).toEqual([first.streamId]);
    });
});
