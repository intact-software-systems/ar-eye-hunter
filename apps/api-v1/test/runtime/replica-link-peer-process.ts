import { createReplicaLinkCertificateIdentity } from '@shared-server/rallar-system/replica-link/create-replica-link-certificate-identity.ts';
import { ReplicaLinkService } from '@shared-server/rallar-system/replica-link/replica-link-service.ts';
import type { ReplicaLinkTlsMaterial } from '@shared-server/rallar-system/replica-link/replica-link-socket-port.ts';
import type { ReplicaLinkTiming } from '@shared-server/rallar-system/replica-link/replica-link-state.ts';
import { decodeALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';

import { createBunReplicaLinkSocketPort } from '../../src/runtime/create-bun-replica-link-socket-port.ts';

/**
 * One end of a replica link as a process of its own, for a test that kills or freezes it:
 * `bun replica-link-peer-process.ts <own stream id> <own port> <peer stream id> <peer port>`, with its TLS
 * material and its timing as JSON in `REPLICA_LINK_TEST_TLS` and `REPLICA_LINK_TEST_TIMING`. It prints one line when it
 * listens and one per link state change, and sends each signal back.
 */
const [ownStreamId, ownPort, peerStreamId, peerPort] = process.argv.slice(2);
const tlsJson = process.env['REPLICA_LINK_TEST_TLS'];
const timingJson = process.env['REPLICA_LINK_TEST_TIMING'];
if (
    ownStreamId === undefined || ownPort === undefined || peerStreamId === undefined || peerPort === undefined ||
    tlsJson === undefined || timingJson === undefined
) {
    throw new Error(
        'replica-link-peer-process needs: own stream id, own port, peer stream id, peer port, REPLICA_LINK_TEST_TLS and REPLICA_LINK_TEST_TIMING'
    );
}
const tls: ReplicaLinkTlsMaterial = JSON.parse(tlsJson);
const timing: ReplicaLinkTiming = JSON.parse(timingJson);

const service = new ReplicaLinkService(
    {
        streamId: ownStreamId,
        listen: { hostname: '127.0.0.1', port: Number(ownPort) },
        tls,
        timing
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
// Every signal it receives goes back to its sender.
service.onDirectMessageDo('signal', ({ scope, recipientSessionIds, message }) => {
    const { right } = decodeALMessageValue(message);
    if (right !== undefined) {
        service.sendDirectMessage({ kind: 'signal', scope, recipientSessionIds, message: right });
    }
});
await service.start();
service.setPeers([{ streamId: peerStreamId, address: `wss://127.0.0.1:${peerPort}` }]);
console.log('listening');
