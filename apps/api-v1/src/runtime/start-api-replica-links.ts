import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { createReplicaLinkCertificateIdentity } from '@shared-server/rallar-system/replica-link/create-replica-link-certificate-identity.ts';
import { createReplicaLinkPeerVerifier } from '@shared-server/rallar-system/replica-link/create-replica-link-peer-verifier.ts';
import {
    REPLICA_LINK_DEFAULT_TIMING,
    REPLICA_LINK_RECONNECT_BACKOFF
} from '@shared-server/rallar-system/replica-link/replica-link-default-timing.ts';
import {
    ReplicaLinkService,
    type ReplicaLinkNoticeOutcomes,
    type ReplicaLinkSendOutcomes
} from '@shared-server/rallar-system/replica-link/replica-link-service.ts';
import type { ReplicaLinkTlsMaterial } from '@shared-server/rallar-system/replica-link/replica-link-socket-port.ts';
import {
    readRtcTopologyDeliveryStreamLinkPeers,
    type RtcTopologyDeliveryStreamLinkPeer
} from '@shared-server/rallar-system/topology/replay/postgres/read-rtc-topology-delivery-stream-link-peers.ts';
import type { AdminOperationsReplicaLinks } from '@shared/api/admin-operations-types.ts';
import { createDefaultBackgroundTimers, createDefaultElapsedTimers, type Timers } from '@shared/resilience/timers.ts';
import { readUntil } from '@shared/resilience/timing/read-until.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { createBunReplicaLinkSocketPort } from './create-bun-replica-link-socket-port.ts';

/** How often a process reads which other processes hold a valid lease and an address. */
export const API_REPLICA_LINK_PEER_READ_INTERVAL_MS = 1_000;

/**
 * The longest a start waits for its links once it is registered. A running process learns of a new one at its next
 * peer read, at most 1,000 ms later, and the new one dials again at most 500 ms after that; the rest is room for the
 * reads and the handshake. Processes that start together wait about 1,000 ms: the first read of one may still see the
 * old rows of the others. A start waits for all of it when a process that would dial this one died, or was stopped and
 * has not started again, and its lease has not expired: a gone peer this end dials refuses at once, or is given up
 * after the 1,000 ms of a connect.
 */
export const API_REPLICA_LINK_START_MAX_WAIT_MS = 2_000;

const START_CHECK_INTERVAL_MS = 10;

export interface ApiReplicaLinkSettings {
    readonly listenHostname: string;
    readonly listenPort: number;
    /** The `wss:` address this process publishes in its lease row, for the others to dial. */
    readonly advertisedAddress: string;
    readonly tls: ReplicaLinkTlsMaterial;
}

export interface StartApiReplicaLinksInput {
    /** `undefined` when the deployment configured no links: none is started. */
    readonly settings: ApiReplicaLinkSettings | undefined;
    readonly database: PSqlSql;
    readonly streamId: string;
    readonly wallClockEpochMs: () => number;
    readonly log: (line: string) => void;
}

type ApiReplicaLinkTraffic = Pick<
    ReplicaLinkService,
    'sendDirectMessage' | 'onDirectMessageDo' | 'sendNotice' | 'sendReplaceableNotice' | 'onNoticeDo'
>;

export interface ApiReplicaLinks extends ApiReplicaLinkTraffic {
    /**
     * The address to write into this process's lease row. It resolves once the listener listens, so no row ever
     * names an address nobody listens on; it rejects when the listener cannot listen, and the process must then
     * not start. Without links it resolves to `undefined`.
     */
    readonly advertisedAddress: Promise<string | undefined>;
    /**
     * Reads the peers and dials them once `registered` resolved, which waits for `advertisedAddress`: a process
     * that dials before its own lease row is written is refused as unknown. A registration that fails starts nothing
     * here; its owner reports it. The answer never rejects. It settles once messages pass both ways between this
     * process and every other that was registered before it, or after `API_REPLICA_LINK_START_MAX_WAIT_MS`: a client
     * this process takes sooner could not be signaled from there.
     */
    followRegistration(registered: Promise<void>): Promise<void>;
    read(): AdminOperationsReplicaLinks;
    /** Does not wait for the registration. */
    stop(): Promise<void>;
}

const NO_REFUSALS: AdminOperationsReplicaLinks['refusals'] = {
    busy: 0,
    silent: 0,
    'hello-refused': 0,
    'unknown-peer': 0,
    'proof-refused': 0,
    'verifier-refused': 0,
    'out-of-turn': 0,
    'frame-too-large': 0
};
const NOTHING_SENT: ReplicaLinkSendOutcomes = { sent: 0, 'link-down': 0, 'link-full': 0, 'too-large': 0 };
const NO_PROOF_REFUSALS: AdminOperationsReplicaLinks['proofRefusals'] = {
    'not-a-certificate': 0,
    'wrong-authority': 0,
    'not-yet-valid': 0,
    expired: 0,
    'bad-signature': 0
};

/**
 * This API process's links to the others (live delivery, slice 3), which carry its RTC signals, fast messages,
 * session route notices and public views of rooms: the process
 * keeps one link per other process that holds a valid lease and an address, and says which are up. Without settings
 * it starts nothing and says so once.
 *
 * With settings, this throws when the certificate, the key and the authority do not make an identity a peer would
 * take for the advertised address, and `advertisedAddress` rejects when the listener cannot listen; the process
 * must then not start. The order is listen, then register with the address, then read and dial the peers.
 */
export function startApiReplicaLinks(input: StartApiReplicaLinksInput): ApiReplicaLinks {
    const { settings } = input;
    if (settings === undefined) {
        return createDisabledReplicaLinks(input.log);
    }
    const timers = createDefaultElapsedTimers();
    const readPeers = async () =>
        await readRtcTopologyDeliveryStreamLinkPeers(input.database, { ownStreamId: input.streamId });
    const service = createReplicaLinkService({ links: input, settings, timers, readPeers });
    let stopped = false;
    let hasReadPeers = false;
    let stopPeerReads: (() => void) | undefined;
    const listening = startListening(service, settings, input.log);
    const startPeerReads = (): void => {
        if (!stopped) {
            stopPeerReads = startReplicaLinkPeerReads({
                readPeers,
                onPeers: (peers) => {
                    service.setPeers(peers);
                    hasReadPeers = true;
                },
                log: input.log
            });
        }
    };
    const followRegistration = async (registered: Promise<void>): Promise<void> => {
        try {
            await registered;
        }
        catch {
            // Not dropped here: the registration's own promise rejects for its owner.
            return;
        }
        startPeerReads();
        const { kind } = await readUntil({
            timers,
            intervalMs: START_CHECK_INTERVAL_MS,
            deadlineAtMs: timers.nowMs() + API_REPLICA_LINK_START_MAX_WAIT_MS,
            read: () => Promise.resolve(stopped || (hasReadPeers && service.isSettled())),
            accept: (isSettled) => isSettled
        });
        if (kind === 'timed-out') {
            input.log(JSON.stringify({ event: 'api-v1.replica-links', status: 'started-without-every-link' }));
        }
    };
    return {
        advertisedAddress: listening.then(() => settings.advertisedAddress),
        followRegistration,
        ...toLinkTraffic(service),
        read: () => toAdminReplicaLinks(service, timers.nowMs()),
        stop: async () => {
            stopped = true;
            stopPeerReads?.();
            await listening.catch(() => undefined);
            await service.stop();
        }
    };
}

function toLinkTraffic(service: ReplicaLinkService): ApiReplicaLinkTraffic {
    return {
        sendDirectMessage: (message) => service.sendDirectMessage(message),
        onDirectMessageDo: (kind, listener) => service.onDirectMessageDo(kind, listener),
        sendNotice: (notice) => service.sendNotice(notice),
        sendReplaceableNotice: (notice, sourceId) => service.sendReplaceableNotice(notice, sourceId),
        onNoticeDo: (listener) => service.onNoticeDo(listener)
    };
}

function createDisabledReplicaLinks(log: StartApiReplicaLinksInput['log']): ApiReplicaLinks {
    log(JSON.stringify({
        event: 'api-v1.replica-links',
        mode: 'disabled',
        message:
            'No replica link is started: none of the RALLAR_REPLICA_LINK_* settings is given. This process sends no RTC signal, no fast message, no live value and no public view of a room to another process.'
    }));
    return {
        advertisedAddress: Promise.resolve(undefined),
        followRegistration: () => Promise.resolve(),
        sendDirectMessage: () => NOTHING_SENT,
        onDirectMessageDo: () => {},
        sendNotice: () => {},
        sendReplaceableNotice: () => {},
        onNoticeDo: () => {},
        read: () => ({
            mode: 'disabled',
            links: [],
            refusals: NO_REFUSALS,
            proofRefusals: NO_PROOF_REFUSALS,
            notices: { sent: 0, dropped: { 'link-down': 0, 'link-full': 0 } },
            processLocal: true
        }),
        stop: () => Promise.resolve()
    };
}

interface CreateReplicaLinkServiceInput {
    readonly links: StartApiReplicaLinksInput;
    readonly settings: ApiReplicaLinkSettings;
    readonly timers: Timers;
    readonly readPeers: () => Promise<readonly RtcTopologyDeliveryStreamLinkPeer[]>;
}

function createReplicaLinkService(input: CreateReplicaLinkServiceInput): ReplicaLinkService {
    const { settings, timers, readPeers } = input;
    const { streamId, wallClockEpochMs, log } = input.links;
    return new ReplicaLinkService(
        {
            streamId,
            listen: { hostname: settings.listenHostname, port: settings.listenPort },
            tls: settings.tls,
            timing: REPLICA_LINK_DEFAULT_TIMING
        },
        {
            sockets: createBunReplicaLinkSocketPort(),
            timers,
            random: Math.random,
            identity: createReplicaLinkCertificateIdentity({
                tls: settings.tls,
                advertisedAddress: settings.advertisedAddress,
                wallClockEpochMs
            }),
            // Asked once per handshake: the lease is read then, not taken from the last peer read.
            verifyPeer: createReplicaLinkPeerVerifier(async (peerStreamId) =>
                (await readPeers()).find((peer) => peer.streamId === peerStreamId)?.address
            ),
            // The stream id and the cause only: nothing of the certificate a stranger sent goes to the log.
            onProofRefused: ({ peerStreamId, cause }) =>
                log(JSON.stringify({ event: 'api-v1.replica-link-proof-refused', peerStreamId, cause })),
            onLinkStateChanged: (state) =>
                log(JSON.stringify({
                    event: 'api-v1.replica-link',
                    peerStreamId: state.peerStreamId,
                    status: state.status,
                    ...(state.status === 'down' ? { reason: state.reason } : {})
                }))
        }
    );
}

async function startListening(
    service: ReplicaLinkService,
    settings: ApiReplicaLinkSettings,
    log: StartApiReplicaLinksInput['log']
): Promise<void> {
    const { listenHostname, listenPort } = settings;
    try {
        await service.start();
    }
    catch (error) {
        throw new Error(
            `The replica link listener could not listen on ${listenHostname}:${listenPort}: ${toError(error).message}`,
            { cause: error }
        );
    }
    log(JSON.stringify({ event: 'api-v1.replica-links', mode: 'mutual-tls', listenHostname, listenPort }));
}

interface ReplicaLinkPeerReadsInput {
    readonly readPeers: () => Promise<readonly RtcTopologyDeliveryStreamLinkPeer[]>;
    readonly onPeers: (peers: readonly RtcTopologyDeliveryStreamLinkPeer[]) => void;
    readonly log: StartApiReplicaLinksInput['log'];
}

/**
 * Reads the peers now and once per interval, sooner after a failure. While reads fail the links stay as the last
 * read left them; the first failure of an outage and the read that ends it are logged, once each. After the stop
 * it answers, a read in flight changes and logs nothing.
 */
function startReplicaLinkPeerReads(input: ReplicaLinkPeerReadsInput): () => void {
    let failing = false;
    let stopped = false;
    const readAndFollow = async (): Promise<void> => {
        try {
            const peers = await input.readPeers();
            if (stopped) {
                return;
            }
            if (failing) {
                failing = false;
                input.log(JSON.stringify({ event: 'api-v1.replica-link-peer-read', status: 'recovered' }));
            }
            input.onPeers(peers);
        }
        catch (error) {
            if (!failing && !stopped) {
                failing = true;
                const { message } = toError(error);
                input.log(JSON.stringify({ event: 'api-v1.replica-link-peer-read', status: 'failed', message }));
            }
            // The repetition owns the wait before the next read.
            throw error;
        }
    };
    const stopReads = startRepeating({
        timers: createDefaultBackgroundTimers(),
        intervalMs: API_REPLICA_LINK_PEER_READ_INTERVAL_MS,
        firstRun: 'now',
        retryBackoff: REPLICA_LINK_RECONNECT_BACKOFF,
        run: readAndFollow
    });
    return () => {
        stopped = true;
        stopReads();
    };
}

function toAdminReplicaLinks(service: ReplicaLinkService, nowMs: number): AdminOperationsReplicaLinks {
    return {
        mode: 'mutual-tls',
        links: service.getLinkStates().map((state) => ({
            peerStreamId: state.peerStreamId,
            status: state.status,
            forMs: Math.round(nowMs - state.sinceMs),
            ...(state.status === 'down' ? { reason: state.reason } : {}),
            ...(state.status === 'up' && state.roundTripMs !== undefined ? { roundTripMs: state.roundTripMs } : {})
        })),
        refusals: service.getRefusalCounts(),
        proofRefusals: service.getProofRefusalCounts(),
        notices: toAdminNotices(service.getNoticeOutcomes()),
        processLocal: true
    };
}

function toAdminNotices({ sent, ...dropped }: ReplicaLinkNoticeOutcomes): AdminOperationsReplicaLinks['notices'] {
    return { sent, dropped };
}
