import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { REPLICA_LINK_HEARTBEAT_TIMEOUT_MS } from '@shared-server/rallar-system/replica-link/replica-link-default-timing.ts';
import type { ReplicaLinkTlsMaterial } from '@shared-server/rallar-system/replica-link/replica-link-socket-port.ts';
import { PSqlRtcTopologyDeliveryRepository } from '@shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-delivery-repository.ts';
import { readFreePort } from '@shared-test/read-free-port.ts';

import {
    API_REPLICA_LINK_PEER_READ_INTERVAL_MS,
    startApiReplicaLinks,
    type ApiReplicaLinks
} from '../../src/runtime/start-api-replica-links.ts';
import { createApiV1TestPGliteDatabaseLifecycle } from '../db/api-v1-test-pglite-database.ts';
import { waitFor } from '../wait-for.ts';
import { createTestCertificateAuthority } from './replica-link-test-certificates.ts';

/** This process dials PEER, whose id sorts after its own. */
const OWN = '00000000-0000-4000-8000-00000000000a';
const PEER = '00000000-0000-4000-8000-00000000000b';
const NO_PROOF_REFUSALS = { 'not-a-certificate': 0, 'wrong-authority': 0, 'not-yet-valid': 0, expired: 0, 'bad-signature': 0 };
const NO_NOTICES = { sent: 0, dropped: { 'link-down': 0, 'link-full': 0 } };
const DAY_MS = 86_400_000;
const NONE = { busy: 0, silent: 0, 'hello-refused': 0, 'unknown-peer': 0, 'proof-refused': 0, 'verifier-refused': 0, 'out-of-turn': 0, 'frame-too-large': 0 };

const authority = createTestCertificateAuthority();
afterAll(() => authority.remove());
const tls = authority.issue(['127.0.0.1']);

/** One database for the file: it takes over a second to start, and no test's time should hold that. */
let lifecycle: Awaited<ReturnType<typeof createApiV1TestPGliteDatabaseLifecycle>>;
beforeAll(async () => {
    lifecycle = await createApiV1TestPGliteDatabaseLifecycle();
}, 30_000);
afterAll(() => lifecycle.close());

const stops: Array<() => Promise<void> | void> = [];
afterEach(async () => {
    for (const stop of stops.splice(0).reverse()) {
        await stop();
    }
    await lifecycle.database`delete from rtc_topology_delivery_stream`;
});

interface Started {
    readonly links: ApiReplicaLinks;
    readonly port: number;
    readonly lines: string[];
    /** When, in ms of `performance.now()`, the links sent each statement to the database. */
    readonly statementTimes: readonly number[];
    /** Whether the database refuses the links' statements from now on. */
    setDatabaseDown(down: boolean): void;
    /** Keeps the answer to every statement sent from now on back, until the function it returns is called. */
    holdDatabaseAnswers(): () => void;
    /** Writes the lease row of another process that says it listens at `address`. */
    registerPeer(address: string): Promise<void>;
}

interface StartOptions {
    readonly port?: number;
    readonly configured?: boolean;
    readonly streamId?: string;
    readonly wallClockEpochMs?: () => number;
    /** The host of the advertised address; the process listens on 127.0.0.1 whatever it says. */
    readonly advertisedHost?: string;
    readonly tls?: ReplicaLinkTlsMaterial;
}

/** The links of one process, with a port nothing else listens on unless a test takes it. */
function start(options: StartOptions = {}): Started {
    const statementTimes: number[] = [];
    let databaseDown = false;
    let released: Promise<void> | undefined;
    const database: PSqlSql = new Proxy(lifecycle.database, {
        apply: (target, thisArgument, argumentList) => {
            statementTimes.push(performance.now());
            const answer = () =>
                databaseDown
                    ? Promise.reject(new Error('the database is down'))
                    : Reflect.apply(target, thisArgument, argumentList);
            return released === undefined ? answer() : released.then(answer);
        }
    });
    const holdDatabaseAnswers = (): () => void => {
        const { promise, resolve } = Promise.withResolvers<void>();
        released = promise;
        return resolve;
    };
    const setDatabaseDown = (down: boolean): void => {
        databaseDown = down;
    };
    const port = options.port ?? readFreePort();
    const lines: string[] = [];
    const links = startApiReplicaLinks({
        settings: options.configured === false
            ? undefined
            : {
                listenHostname: '127.0.0.1',
                listenPort: port,
                advertisedAddress: `wss://${options.advertisedHost ?? '127.0.0.1'}:${port}`,
                tls: options.tls ?? tls
            },
        database,
        streamId: options.streamId ?? OWN,
        wallClockEpochMs: options.wallClockEpochMs ?? Date.now,
        log: (line) => lines.push(line)
    });
    stops.push(() => links.stop());
    const registerPeer = async (address: string): Promise<void> => {
        await register(PEER, address);
    };
    return { links, port, lines, statementTimes, setDatabaseDown, holdDatabaseAnswers, registerPeer };
}

async function register(streamId: string, linkAddress: string): Promise<void> {
    await new PSqlRtcTopologyDeliveryRepository(lifecycle.database).registerStream({ streamId, leaseDurationMs: 60_000, linkAddress });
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
        const { links, port } = start();

        expect(await links.advertisedAddress).toBe(`wss://127.0.0.1:${port}`);
        expect(await opens(port)).toBe(true);
    });

    test('say no address, and why, when the listener cannot listen: the process must not start', async () => {
        const port = readFreePort();
        const taken = Bun.listen({ hostname: '127.0.0.1', port, socket: { data: () => undefined } });
        stops.push(() => taken.stop(true));
        const { links, lines } = start({ port });

        await expect(links.advertisedAddress).rejects.toThrow(
            `The replica link listener could not listen on 127.0.0.1:${port}: `
        );
        expect(lines).toEqual([]);
    });

    test('read no peer and dial none before this process is registered, and do both once it is', async () => {
        const { links, statementTimes, registerPeer } = start();
        await registerPeer(`wss://127.0.0.1:${readFreePort()}`);
        const registered = Promise.withResolvers<void>();
        void links.followRegistration(registered.promise);
        await links.advertisedAddress;
        await pause(API_REPLICA_LINK_PEER_READ_INTERVAL_MS + 300);

        expect(statementTimes.length).toBe(0);
        expect(links.read().links).toEqual([]);

        registered.resolve();
        const down = await waitFor(
            'the link to the peer nobody listens for',
            () => Promise.resolve(links.read().links.find((link) => link.reason === 'connect-failed'))
        );
        expect(down).toMatchObject({ peerStreamId: PEER, status: 'down', reason: 'connect-failed' });
        expect(down.forMs).toBeGreaterThanOrEqual(0);
        expect(links.read()).toMatchObject({ mode: 'mutual-tls', refusals: NONE, proofRefusals: NO_PROOF_REFUSALS, notices: NO_NOTICES, processLocal: true });
    });

    test('say in the admin read and in one log line per refusal that a peer\'s certificate is expired, with nothing of the certificate', async () => {
        const clock = { offsetMs: 0 };
        const accepting = start({ streamId: PEER, wallClockEpochMs: () => Date.now() + clock.offsetMs });
        const dialing = start();
        await register(OWN, `wss://127.0.0.1:${dialing.port}`);
        await register(PEER, `wss://127.0.0.1:${accepting.port}`);
        clock.offsetMs = 3 * DAY_MS;
        void accepting.links.followRegistration(Promise.resolve());
        void dialing.links.followRegistration(Promise.resolve());

        await waitFor('the dialing end to be refused', () => Promise.resolve(dialing.links.read().links.find((link) => link.reason === 'refused-by-peer')));
        await accepting.links.stop();

        const { refusals, proofRefusals } = accepting.links.read();
        const refusalLines = accepting.lines.map((line) => JSON.parse(line)).filter((line) => line.event === 'api-v1.replica-link-proof-refused');
        expect(proofRefusals.expired).toBeGreaterThanOrEqual(1);
        expect(proofRefusals).toEqual({ ...NO_PROOF_REFUSALS, expired: refusals['proof-refused'] });
        expect(refusalLines).toEqual(
            Array.from({ length: proofRefusals.expired }, () => ({ event: 'api-v1.replica-link-proof-refused', peerStreamId: OWN, cause: 'expired' }))
        );
    });

    test('stop without waiting for a registration that never settles', async () => {
        const { links } = start();
        void links.followRegistration(new Promise<void>(() => undefined));
        await links.advertisedAddress;

        expect(await Promise.race([links.stop().then(() => 'stopped'), pause(1_000).then(() => 'hung')])).toBe('stopped');
    });

    test('read no peer after they stopped', async () => {
        const { links, statementTimes } = start();
        void links.followRegistration(Promise.resolve());
        await waitFor('the first read of the peers', () => Promise.resolve(statementTimes.length > 0 ? true : undefined));
        await links.stop();
        const atStop = statementTimes.length;
        await pause(API_REPLICA_LINK_PEER_READ_INTERVAL_MS + 300);

        expect(statementTimes.length).toBe(atStop);
    });

    test('start no peer read when the registration failed: its owner reports that and the process stops', async () => {
        const { links, statementTimes } = start();
        void links.followRegistration(Promise.reject(new Error('the stream is already registered')));
        await pause(API_REPLICA_LINK_PEER_READ_INTERVAL_MS + 300);

        expect(statementTimes.length).toBe(0);
    });
});

describe('the start of an API process whose lease rows name a process that is dead', () => {
    /** Far above the cost of a link between two processes of one machine, and far below the bound. */
    const NO_WAIT_MS = 1_000;

    /** How long the start waited for its links. */
    async function measureStart(streamId: string, peerId: string): Promise<{ readonly waitedMs: number; readonly lines: readonly string[]; }> {
        const { links, lines } = start({ streamId });
        await register(peerId, `wss://127.0.0.1:${readFreePort()}`);
        await links.advertisedAddress;
        const startedAtMs = performance.now();
        await links.followRegistration(Promise.resolve());
        return { waitedMs: performance.now() - startedAtMs, lines };
    }
    const toWaitLines = (lines: readonly string[]) => lines.map((line) => JSON.parse(line)).filter((line) => line.status === 'started-without-every-link');

    test('does not wait for it when this process is the end that dials: the dial is refused at once', async () => {
        const { waitedMs, lines } = await measureStart(OWN, PEER);

        expect(waitedMs).toBeLessThan(NO_WAIT_MS);
        expect(toWaitLines(lines)).toEqual([]);
    });

    test('waits about 2 s for one that should have dialed, no longer, and says so', async () => {
        const { waitedMs, lines } = await measureStart(PEER, OWN);

        // Figures of its own: a longer bound in the code must fail here.
        expect(waitedMs).toBeGreaterThanOrEqual(1_995);
        expect(waitedMs).toBeLessThan(3_000);
        expect(toWaitLines(lines)).toHaveLength(1);
    });

    test('does not wait for the process it replaces at its own address', async () => {
        const port = readFreePort();
        // OWN would have dialed: without its successor in the read, the start would wait for all of the bound.
        await register(OWN, `wss://127.0.0.1:${port}`);
        const { links, lines } = start({ port, streamId: PEER });
        await links.advertisedAddress;
        const startedAtMs = performance.now();

        await links.followRegistration(register(PEER, `wss://127.0.0.1:${port}`));

        expect(performance.now() - startedAtMs).toBeLessThan(NO_WAIT_MS);
        expect(toWaitLines(lines)).toEqual([]);
        expect(links.read().links).toEqual([]);
    });

    test('waits for its new neighbors only, when every process was replaced at its address', async () => {
        const replaced = Array.from({ length: 3 }, () => ({ port: readFreePort(), streamId: crypto.randomUUID() }));
        for (const { port } of replaced) {
            await register(crypto.randomUUID(), `wss://127.0.0.1:${port}`);
        }
        const started = replaced.map((options) => ({ ...options, ...start(options) }));
        await Promise.all(started.map(({ links }) => links.advertisedAddress));
        for (const { port, streamId } of replaced) {
            await register(streamId, `wss://127.0.0.1:${port}`);
        }
        const startedAtMs = performance.now();

        await Promise.all(started.map(({ links }) => links.followRegistration(Promise.resolve())));

        expect(performance.now() - startedAtMs).toBeLessThan(NO_WAIT_MS);
        for (const { links, lines } of started) {
            expect(toWaitLines(lines)).toEqual([]);
            expect(links.read().links.map(({ status }) => status)).toEqual(['up', 'up']);
        }
    });

    test('waits for nothing when no other process is registered', async () => {
        const { links } = start();
        await links.advertisedAddress;
        const startedAtMs = performance.now();

        await links.followRegistration(Promise.resolve());

        expect(performance.now() - startedAtMs).toBeLessThan(NO_WAIT_MS);
    });
});

describe('the peer read of an API process whose database fails', () => {
    const peerReadLines = (lines: readonly string[]) => lines.map((line) => JSON.parse(line)).filter((line) => line.event === 'api-v1.replica-link-peer-read');

    test('is tried again after 100, 200 and 400 ms, not after the interval', async () => {
        const { links, statementTimes, setDatabaseDown } = start();
        setDatabaseDown(true);
        void links.followRegistration(Promise.resolve());
        await waitFor('four reads', () => Promise.resolve(statementTimes.length >= 4 ? true : undefined));

        const waits = statementTimes.slice(1, 4).map((time, index) => time - statementTimes[index]!);
        for (const [index, backoffMs] of [100, 200, 400].entries()) {
            expect(waits[index]).toBeGreaterThanOrEqual(backoffMs - 2);
            expect(waits[index]).toBeLessThan(API_REPLICA_LINK_PEER_READ_INTERVAL_MS);
        }
    });

    test('says so once per outage, and once that it works again', async () => {
        const { links, lines, statementTimes, setDatabaseDown } = start();
        const failed = { event: 'api-v1.replica-link-peer-read', status: 'failed', message: 'the database is down' };
        const recovered = { event: 'api-v1.replica-link-peer-read', status: 'recovered' };
        const readsUntil = async (count: number): Promise<void> => {
            const target = statementTimes.length + count;
            await waitFor(`${count} more reads`, () => Promise.resolve(statementTimes.length >= target ? true : undefined));
        };
        setDatabaseDown(true);
        void links.followRegistration(Promise.resolve());
        await readsUntil(3);
        expect(peerReadLines(lines)).toEqual([failed]);

        setDatabaseDown(false);
        await readsUntil(3);
        expect(peerReadLines(lines)).toEqual([failed, recovered]);

        setDatabaseDown(true);
        await readsUntil(3);
        expect(peerReadLines(lines)).toEqual([failed, recovered, failed]);
    });

    test.each(
        [
            ['fails, in no outage before', false, []],
            ['works again after an outage', true, ['failed']]
        ] as const
    )('says nothing when a read under way at the stop %s', async (_name, downBefore, statusesBefore) => {
        const { links, lines, statementTimes, setDatabaseDown, holdDatabaseAnswers } = start();
        setDatabaseDown(downBefore);
        void links.followRegistration(Promise.resolve());
        await waitFor('the first read', () => Promise.resolve(statementTimes.length > 0 ? true : undefined));
        await pause(20);
        const release = holdDatabaseAnswers();
        const answered = statementTimes.length;
        await waitFor('a read under way', () => Promise.resolve(statementTimes.length > answered ? true : undefined));
        await links.stop();
        setDatabaseDown(!downBefore);
        release();
        await pause(100);

        expect(peerReadLines(lines).map((line) => line.status)).toEqual([...statusesBefore]);
    });

    test('says nothing while every read works', async () => {
        const { links, lines, statementTimes } = start();
        void links.followRegistration(Promise.resolve());
        await waitFor('two reads', () => Promise.resolve(statementTimes.length >= 2 ? true : undefined));

        expect(peerReadLines(lines)).toEqual([]);
    });
});

describe('what an API process reports of a link that is up', () => {
    test('how long it has been up and its last round trip in the admin read, and its state in one log line', async () => {
        const accepting = start({ streamId: PEER });
        const dialing = start();
        await register(OWN, `wss://127.0.0.1:${dialing.port}`);
        await register(PEER, `wss://127.0.0.1:${accepting.port}`);
        const beforeUpMs = performance.now();
        void accepting.links.followRegistration(Promise.resolve());
        void dialing.links.followRegistration(Promise.resolve());
        const isMeasured = () => dialing.links.read().links.find((link) => link.roundTripMs !== undefined);
        await waitFor('the first round trip', () => Promise.resolve(isMeasured()));
        await pause(300);
        const [link] = dialing.links.read().links;

        // The dialing end pings as soon as it is up, so the round trip is there at once.
        expect(link).toMatchObject({ peerStreamId: PEER, status: 'up' });
        expect(link!.forMs).toBeGreaterThanOrEqual(300 - 5);
        expect(link!.forMs).toBeLessThanOrEqual(performance.now() - beforeUpMs + 1);
        expect(link!.roundTripMs).toBeGreaterThan(0);
        expect(link!.roundTripMs).toBeLessThan(REPLICA_LINK_HEARTBEAT_TIMEOUT_MS);
        expect(dialing.lines.map((line) => JSON.parse(line)).filter((line) => line.event === 'api-v1.replica-link' && line.status === 'up'))
            .toEqual([{ event: 'api-v1.replica-link', peerStreamId: PEER, status: 'up' }]);
    });
});

describe('the certificate an API process is configured with, against the address it advertises', () => {
    test.each(
        [
            [
                'names another host',
                '127.0.0.1',
                ['10.0.0.9', 'other.internal'],
                undefined,
                /names IP Address:10\.0\.0\.9, DNS:other\.internal, not 127\.0\.0\.1, the host of this process's advertised address/u
            ],
            [
                'names the host by a wildcard only',
                'a.b.internal',
                ['*.b.internal'],
                undefined,
                /names DNS:\*\.b\.internal, not a\.b\.internal, .* A wildcard name does not count\./u
            ],
            [
                'names a host below an advertised host that starts with a dot',
                '.internal',
                ['a.internal'],
                undefined,
                /names DNS:a\.internal, not \.internal, the host of this process's advertised address/u
            ],
            ['serves the listening end only', '127.0.0.1', ['127.0.0.1'], ['serverAuth'], /extended key usage/u],
            ['serves the dialing end only', '127.0.0.1', ['127.0.0.1'], ['clientAuth'], /extended key usage/u]
        ] as const
    )('stops the start, before anything listens, when it %s', async (_name, advertisedHost, names, uses, message) => {
        const port = readFreePort();

        expect(() => start({ port, advertisedHost, tls: authority.issue(names, { uses }) })).toThrow(message);
        expect(await opens(port)).toBe(false);
    });

    test.each(
        [
            ['names the host in other letter case', 'localhost', ['LocalHost'], undefined],
            ['does not say what it may be used for', '127.0.0.1', ['127.0.0.1'], []]
        ] as const
    )('links two processes when it %s', async (_name, advertisedHost, names, uses) => {
        const material = authority.issue(names, { uses });
        const dialing = start({ advertisedHost, tls: material });
        const accepting = start({ streamId: PEER, advertisedHost, tls: material });
        await register(OWN, `wss://${advertisedHost}:${dialing.port}`);
        await register(PEER, `wss://${advertisedHost}:${accepting.port}`);
        void dialing.links.followRegistration(Promise.resolve());
        void accepting.links.followRegistration(Promise.resolve());

        for (const { links } of [dialing, accepting]) {
            await waitFor('the link to be up', () => Promise.resolve(links.read().links.find((link) => link.status === 'up')));
        }
    });

    test('starts when it names the IPv6 address the process advertises, however that address is written', async () => {
        const { links, port } = start({ advertisedHost: '[2001:db8::1]', tls: authority.issue(['2001:db8:0:0:0:0:0:1']) });

        expect(await links.advertisedAddress).toBe(`wss://[2001:db8::1]:${port}`);
    });
});

describe('the replica links of an API process, when not configured', () => {
    test('listen nowhere, publish no address, say so once, and report themselves disabled', async () => {
        const { links, lines, port } = start({ configured: false });
        void links.followRegistration(Promise.resolve());

        expect(await links.advertisedAddress).toBeUndefined();
        expect(await opens(port)).toBe(false);
        expect(lines.map((line) => JSON.parse(line))).toMatchObject([{ event: 'api-v1.replica-links', mode: 'disabled' }]);
        expect(links.read()).toEqual({
            mode: 'disabled',
            links: [],
            refusals: NONE,
            proofRefusals: NO_PROOF_REFUSALS,
            notices: NO_NOTICES,
            processLocal: true
        });
    });
});
