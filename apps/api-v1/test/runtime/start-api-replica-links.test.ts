import { afterAll, afterEach, describe, expect, test } from 'bun:test';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { PSqlRtcTopologyDeliveryRepository } from '@shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-delivery-repository.ts';

import {
    API_REPLICA_LINK_PEER_READ_INTERVAL_MS,
    startApiReplicaLinks,
    type ApiReplicaLinks
} from '../../src/runtime/replica-link/start-api-replica-links.ts';
import { createApiV1TestPGliteDatabaseLifecycle } from '../db/api-v1-test-pglite-database.ts';
import { waitFor } from '../db/pglite-traced-rallar-test-runtime.ts';
import { readFreePort } from './read-free-port.ts';
import { createTestCertificateAuthority } from './replica-link-test-certificates.ts';

/** This process dials PEER, whose id sorts after its own. */
const OWN = '00000000-0000-4000-8000-00000000000a';
const PEER = '00000000-0000-4000-8000-00000000000b';
const NONE = { busy: 0, silent: 0, 'hello-refused': 0, 'unknown-peer': 0, 'proof-refused': 0, 'verifier-refused': 0, 'out-of-turn': 0, 'frame-too-large': 0 };

const authority = createTestCertificateAuthority();
afterAll(() => authority.remove());
const tls = authority.issue(['127.0.0.1']);

const stops: Array<() => Promise<void> | void> = [];
afterEach(async () => {
    for (const stop of stops.splice(0).reverse()) {
        await stop();
    }
});

interface Started {
    readonly links: ApiReplicaLinks;
    readonly port: number;
    readonly lines: string[];
    /** How many statements the links sent to the database. */
    readonly statements: () => number;
    /** Writes the lease row of another process that says it listens at `address`. */
    registerPeer(address: string): Promise<void>;
}

/** The links of one process on a database of its own, with a port nothing else listens on unless a test takes it. */
async function start(options: { readonly port?: number; readonly configured?: boolean; } = {}): Promise<Started> {
    const lifecycle = await createApiV1TestPGliteDatabaseLifecycle();
    stops.push(() => lifecycle.close());
    let statements = 0;
    const database: PSqlSql = new Proxy(lifecycle.database, {
        apply: (target, thisArgument, argumentList) => {
            statements += 1;
            return Reflect.apply(target, thisArgument, argumentList);
        }
    });
    const port = options.port ?? readFreePort();
    const lines: string[] = [];
    const links = startApiReplicaLinks({
        settings: options.configured === false
            ? undefined
            : { listenHostname: '127.0.0.1', listenPort: port, advertisedAddress: `wss://127.0.0.1:${port}`, tls },
        database,
        streamId: OWN,
        wallClockEpochMs: Date.now,
        log: (line) => lines.push(line)
    });
    stops.push(() => links.stop());
    const registerPeer = async (address: string): Promise<void> => {
        await new PSqlRtcTopologyDeliveryRepository(lifecycle.database).registerStream({
            streamId: PEER,
            leaseDurationMs: 60_000,
            linkAddress: address
        });
    };
    return { links, port, lines, statements: () => statements, registerPeer };
}

/** Whether a client with a certificate of the authority gets a WebSocket on the port. */
function opens(port: number): Promise<boolean> {
    return new Promise((resolve) => {
        const socket: WebSocket = Reflect.construct(WebSocket, [
            `wss://127.0.0.1:${port}`,
            { tls: { key: tls.privateKey, cert: tls.certificate, ca: tls.certificateAuthority } }
        ]);
        socket.addEventListener('open', () => {
            socket.close();
            resolve(true);
        });
        socket.addEventListener('error', () => resolve(false));
    });
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('the replica links of an API process, when configured', () => {
    test('listen before they say which address to publish', async () => {
        const { links, port } = await start();

        expect(await links.advertisedAddress).toBe(`wss://127.0.0.1:${port}`);
        expect(await opens(port)).toBe(true);
    });

    test('say no address, and why, when the listener cannot listen: the process must not start', async () => {
        const port = readFreePort();
        const taken = Bun.listen({ hostname: '127.0.0.1', port, socket: { data: () => undefined } });
        stops.push(() => taken.stop(true));
        const { links, lines } = await start({ port });

        await expect(links.advertisedAddress).rejects.toThrow(
            `The replica link listener could not listen on 127.0.0.1:${port}: `
        );
        expect(lines).toEqual([]);
    });

    test('read no peer and dial none before this process is registered, and do both once it is', async () => {
        const { links, statements, registerPeer } = await start();
        await registerPeer(`wss://127.0.0.1:${readFreePort()}`);
        const registered = Promise.withResolvers<void>();
        links.followRegistration(registered.promise);
        await links.advertisedAddress;
        await pause(API_REPLICA_LINK_PEER_READ_INTERVAL_MS + 300);

        expect(statements()).toBe(0);
        expect(links.read().links).toEqual([]);

        registered.resolve();
        const down = await waitFor('the link to the peer nobody listens for', () =>
            Promise.resolve(links.read().links.find((link) => link.reason === 'connect-failed')));
        expect(down).toMatchObject({ peerStreamId: PEER, status: 'down', reason: 'connect-failed' });
        expect(down.forMs).toBeGreaterThanOrEqual(0);
        expect(links.read()).toMatchObject({ mode: 'mutual-tls', refusals: NONE, processLocal: true });
    });

    test('stop without waiting for a registration that never settles', async () => {
        const { links } = await start();
        links.followRegistration(new Promise<void>(() => undefined));
        await links.advertisedAddress;

        expect(await Promise.race([links.stop().then(() => 'stopped'), pause(1_000).then(() => 'hung')])).toBe('stopped');
    });

    test('read no peer after they stopped', async () => {
        const { links, statements } = await start();
        links.followRegistration(Promise.resolve());
        await waitFor('the first read of the peers', () => Promise.resolve(statements() > 0 ? true : undefined));
        await links.stop();
        const atStop = statements();
        await pause(API_REPLICA_LINK_PEER_READ_INTERVAL_MS + 300);

        expect(statements()).toBe(atStop);
    });

    test('start no peer read when the registration failed: its owner reports that and the process stops', async () => {
        const { links, statements } = await start();
        links.followRegistration(Promise.reject(new Error('the stream is already registered')));
        await pause(API_REPLICA_LINK_PEER_READ_INTERVAL_MS + 300);

        expect(statements()).toBe(0);
    });
});

describe('the replica links of an API process, when not configured', () => {
    test('listen nowhere, publish no address, say so once, and report themselves disabled', async () => {
        const { links, lines, port } = await start({ configured: false });
        links.followRegistration(Promise.resolve());

        expect(await links.advertisedAddress).toBeUndefined();
        expect(await opens(port)).toBe(false);
        expect(lines.map((line) => JSON.parse(line))).toMatchObject([{ event: 'api-v1.replica-links', mode: 'disabled' }]);
        expect(links.read()).toEqual({ mode: 'disabled', links: [], refusals: NONE, processLocal: true });
    });
});
