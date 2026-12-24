import {
    REPLICA_LINK_HEARTBEAT_INTERVAL_MS,
    REPLICA_LINK_HEARTBEAT_TIMEOUT_MS,
    REPLICA_LINK_RECONNECT_BACKOFF
} from '@shared-server/rallar-system/replica-link/replica-link-default-timing.ts';
import { ReplicaLinkService } from '@shared-server/rallar-system/replica-link/replica-link-service.ts';
import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';

import { createBunReplicaLinkSocketPort } from '../../src/runtime/create-bun-replica-link-socket-port.ts';

/**
 * One end of a replica link as a process of its own, for a test that kills or freezes it:
 * `bun replica-link-peer-process.ts <own stream id> <own port> <peer stream id> <peer port>`. It prints one line
 * when it listens and one per link state change.
 */
const [ownStreamId, ownPort, peerStreamId, peerPort] = process.argv.slice(2);
if (ownStreamId === undefined || ownPort === undefined || peerStreamId === undefined || peerPort === undefined) {
    throw new Error('replica-link-peer-process needs: own stream id, own port, peer stream id, peer port');
}

const service = new ReplicaLinkService(
    {
        streamId: ownStreamId,
        listen: { hostname: '127.0.0.1', port: Number(ownPort) },
        tls: undefined,
        timing: {
            heartbeatIntervalMs: REPLICA_LINK_HEARTBEAT_INTERVAL_MS,
            heartbeatTimeoutMs: REPLICA_LINK_HEARTBEAT_TIMEOUT_MS,
            reconnectBackoff: REPLICA_LINK_RECONNECT_BACKOFF
        }
    },
    {
        sockets: createBunReplicaLinkSocketPort(),
        timers: createDefaultElapsedTimers(),
        random: Math.random,
        verifyPeer: (streamId) => Promise.resolve(streamId === peerStreamId),
        onLinkStateChanged: (state) => console.log(JSON.stringify(state))
    }
);
await service.start();
service.setPeers([{ streamId: peerStreamId, address: `ws://127.0.0.1:${peerPort}` }]);
console.log('listening');
