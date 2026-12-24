import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { createReplicaLinkCertificateIdentity } from '@shared-server/rallar-system/replica-link/create-replica-link-certificate-identity.ts';
import { createReplicaLinkPeerVerifier } from '@shared-server/rallar-system/replica-link/create-replica-link-peer-verifier.ts';
import {
    REPLICA_LINK_HEARTBEAT_INTERVAL_MS,
    REPLICA_LINK_HEARTBEAT_TIMEOUT_MS,
    REPLICA_LINK_RECONNECT_BACKOFF,
    REPLICA_LINK_STABLE_AFTER_MS
} from '@shared-server/rallar-system/replica-link/replica-link-default-timing.ts';
import { ReplicaLinkService } from '@shared-server/rallar-system/replica-link/replica-link-service.ts';
import type { ReplicaLinkTlsMaterial } from '@shared-server/rallar-system/replica-link/replica-link-socket-port.ts';
import { readRtcTopologyDeliveryStreamLinkPeers } from '@shared-server/rallar-system/topology/replay/postgres/read-rtc-topology-delivery-stream-link-peers.ts';
import type { AdminOperationsReplicaLinks } from '@shared/api/admin-operations-types.ts';
import { createDefaultBackgroundTimers, createDefaultElapsedTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { createBunReplicaLinkSocketPort } from './create-bun-replica-link-socket-port.ts';

/** How often a process reads which other processes hold a valid lease and an address. */
export const API_REPLICA_LINK_PEER_READ_INTERVAL_MS = 1_000;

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

export interface ApiReplicaLinks {
    /**
     * The address to write into this process's lease row. It resolves once the listener listens, so no row ever
     * names an address nobody listens on; it rejects when the listener cannot listen, and the process must then
     * not start. Without links it resolves to `undefined`.
     */
    readonly advertisedAddress: Promise<string | undefined>;
    /**
     * Reads the peers and dials them once `registered` resolved: a process that dials before its own lease row is
     * written is refused as unknown. A registration that fails starts nothing here; its owner reports it.
     */
    followRegistration(registered: Promise<void>): void;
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
const NO_PROOF_REFUSALS: AdminOperationsReplicaLinks['proofRefusals'] = {
    'not-a-certificate': 0,
    'wrong-authority': 0,
    'not-yet-valid': 0,
    expired: 0,
    'bad-signature': 0
};

/**
 * This API process's links to the others (live delivery, slice 3). They carry no traffic yet: the process keeps
 * one link per other process that holds a valid lease and an address, and says which are up. Without settings it
 * starts nothing and says so once.
 *
 * With settings, this throws when the certificate, the key and the authority do not make an identity a peer would
 * take for the advertised address, and `advertisedAddress` rejects when the listener cannot listen; the process
 * must then not start. The order is listen, then register with the address, then read and dial the peers.
 */
export function startApiReplicaLinks(input: StartApiReplicaLinksInput): ApiReplicaLinks {
    const { settings } = input;
    if (settings === undefined) {
        input.log(JSON.stringify({
            event: 'api-v1.replica-links',
            mode: 'disabled',
            message:
                'No replica link is started: none of the RALLAR_REPLICA_LINK_* settings is given. This process reaches the others through PostgreSQL only.'
        }));
        return {
            advertisedAddress: Promise.resolve(undefined),
            followRegistration: () => {},
            read: () => ({
                mode: 'disabled',
                links: [],
                refusals: NO_REFUSALS,
                proofRefusals: NO_PROOF_REFUSALS,
                processLocal: true
            }),
            stop: () => Promise.resolve()
        };
    }
    const timers = createDefaultElapsedTimers();
    const readPeers = async () =>
        await readRtcTopologyDeliveryStreamLinkPeers(input.database, { ownStreamId: input.streamId });
    const service = new ReplicaLinkService(
        {
            streamId: input.streamId,
            listen: { hostname: settings.listenHostname, port: settings.listenPort },
            tls: settings.tls,
            timing: {
                heartbeatIntervalMs: REPLICA_LINK_HEARTBEAT_INTERVAL_MS,
                heartbeatTimeoutMs: REPLICA_LINK_HEARTBEAT_TIMEOUT_MS,
                reconnectBackoff: REPLICA_LINK_RECONNECT_BACKOFF,
                stableAfterMs: REPLICA_LINK_STABLE_AFTER_MS
            }
        },
        {
            sockets: createBunReplicaLinkSocketPort(),
            timers,
            random: Math.random,
            identity: createReplicaLinkCertificateIdentity({
                tls: settings.tls,
                advertisedAddress: settings.advertisedAddress,
                wallClockEpochMs: input.wallClockEpochMs
            }),
            // Asked once per handshake: the lease is read then, not taken from the last peer read.
            verifyPeer: createReplicaLinkPeerVerifier(async (streamId) =>
                (await readPeers()).find((peer) => peer.streamId === streamId)?.address
            ),
            // The stream id and the cause only: nothing of the certificate a stranger sent goes to the log.
            onProofRefused: ({ peerStreamId, cause }) =>
                input.log(JSON.stringify({ event: 'api-v1.replica-link-proof-refused', peerStreamId, cause })),
            onLinkStateChanged: (state) => input.log(JSON.stringify({ event: 'api-v1.replica-link', ...state }))
        }
    );
    let stopped = false;
    let stopPeerReads: (() => void) | undefined;
    const listening = service.start().then(
        () => {
            input.log(JSON.stringify({
                event: 'api-v1.replica-links',
                mode: 'mutual-tls',
                listenHostname: settings.listenHostname,
                listenPort: settings.listenPort
            }));
        },
        (error) => {
            throw new Error(
                `The replica link listener could not listen on ${settings.listenHostname}:${settings.listenPort}: ${
                    toError(error).message
                }`,
                { cause: error }
            );
        }
    );
    const startPeerReads = (): void => {
        if (stopped) {
            return;
        }
        stopPeerReads = startRepeating({
            timers: createDefaultBackgroundTimers(),
            intervalMs: API_REPLICA_LINK_PEER_READ_INTERVAL_MS,
            firstRun: 'now',
            retryBackoff: REPLICA_LINK_RECONNECT_BACKOFF,
            run: async () => {
                const peers = await readPeers();
                if (!stopped) {
                    service.setPeers(peers);
                }
            }
        });
    };
    return {
        advertisedAddress: listening.then(() => settings.advertisedAddress),
        // Neither failure is dropped: the listener's rejects `advertisedAddress`, the registration's its own promise.
        followRegistration: (registered) =>
            void Promise.all([listening, registered]).then(startPeerReads, () => undefined),
        read: () => ({
            mode: 'mutual-tls',
            links: service.getLinkStates().map((state) => ({
                peerStreamId: state.peerStreamId,
                status: state.status,
                forMs: Math.round(timers.nowMs() - state.sinceMs),
                ...(state.status === 'down' ? { reason: state.reason } : {}),
                ...(state.status === 'up' && state.roundTripMs !== undefined ? { roundTripMs: state.roundTripMs } : {})
            })),
            refusals: service.getRefusalCounts(),
            proofRefusals: service.getProofRefusalCounts(),
            processLocal: true
        }),
        stop: async () => {
            stopped = true;
            stopPeerReads?.();
            await listening.catch(() => undefined);
            await service.stop();
        }
    };
}
