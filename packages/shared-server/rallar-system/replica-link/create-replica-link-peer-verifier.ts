import { X509Certificate } from 'node:crypto';

import { isCertificateForAddress } from './is-certificate-for-address.ts';
import type { ReplicaLinkPeerClaim } from './replica-link-socket-port.ts';

/**
 * The verifier of both ends of a link: the claimed stream id must have an address, which with peers read from
 * lease rows means a valid lease, and the certificate the peer showed must name that address's host. Processes
 * on one host share a certificate (D1264), so this holds a peer to its host, not to its process.
 */
export function createReplicaLinkPeerVerifier(
    readPeerAddress: (streamId: string) => Promise<string | undefined>
): (claim: ReplicaLinkPeerClaim) => Promise<boolean> {
    return async (claim) => {
        const { certificate } = claim.transport;
        const address = await readPeerAddress(claim.streamId);
        return address !== undefined && certificate !== undefined &&
            isCertificateForAddress(new X509Certificate(Buffer.from(certificate, 'base64')), address);
    };
}
