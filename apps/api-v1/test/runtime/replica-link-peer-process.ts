import { createReplicaLinkCertificateIdentity } from '@shared-server/rallar-system/replica-link/create-replica-link-certificate-identity.ts';
import {
    REPLICA_LINK_HEARTBEAT_INTERVAL_MS,
    REPLICA_LINK_HEARTBEAT_TIMEOUT_MS,
    REPLICA_LINK_RECONNECT_BACKOFF,
    REPLICA_LINK_STABLE_AFTER_MS
} from '@shared-server/rallar-system/replica-link/replica-link-default-timing.ts';
import { ReplicaLinkService } from '@shared-server/rallar-system/replica-link/replica-link-service.ts';
import type { ReplicaLinkTlsMaterial } from '@shared-server/rallar-system/replica-link/replica-link-socket-port.ts';
import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';

import { createBunReplicaLinkSocketPort } from '../../src/runtime/create-bun-replica-link-socket-port.ts';

/**
 * One end of a replica link as a process of its own, for a test that kills or freezes it:
 * `bun replica-link-peer-process.ts <own stream id> <own port> <peer stream id> <peer port>`, with its TLS
 * material as JSON in `REPLICA_LINK_TEST_TLS`. It prints one line when it listens and one per link state change.
 */
const [ownStreamId, ownPort, peerStreamId, peerPort] = process.argv.slice(2);
const tlsJson = process.env['REPLICA_LINK_TEST_TLS'];
if (
    ownStreamId === undefined || ownPort === undefined || peerStreamId === undefined || peerPort === undefined ||
    tlsJson === undefined
) {
    throw new Error(
        'replica-link-peer-process needs: own stream id, own port, peer stream id, peer port, and REPLICA_LINK_TEST_TLS'
    );
}
const tls: ReplicaLinkTlsMaterial = JSON.parse(tlsJson);

const service = new ReplicaLinkService(
    {
        streamId: ownStreamId,
        listen: { hostname: '127.0.0.1', port: Number(ownPort) },
        tls,
        timing: {
            heartbeatIntervalMs: REPLICA_LINK_HEARTBEAT_INTERVAL_MS,
            heartbeatTimeoutMs: REPLICA_LINK_HEARTBEAT_TIMEOUT_MS,
            reconnectBackoff: REPLICA_LINK_RECONNECT_BACKOFF,
            stableAfterMs: REPLICA_LINK_STABLE_AFTER_MS
        }
    },
    {
        sockets: createBunReplicaLinkSocketPort(),
        timers: createDefaultElapsedTimers(),
        random: Math.random,
        identity: createReplicaLinkCertificateIdentity({
            tls,
            advertisedAddress: `wss://127.0.0.1:${ownPort}`,
            wallClockEpochMs: Date.now
        }),
        verifyPeer: (claim) => Promise.resolve(claim.streamId === peerStreamId),
        onProofRefused: () => {},
        onLinkStateChanged: (state) => console.log(JSON.stringify(state))
    }
);
await service.start();
service.setPeers([{ streamId: peerStreamId, address: `wss://127.0.0.1:${peerPort}` }]);
console.log('listening');
