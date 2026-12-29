import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALOutboundMessageRuntime } from '../../alm/outbound/al-outbound-message-runtime.ts';

export interface RtcPublicationProofVerifierPort {
    verifyPublicationProof(message: ALMessage, clock: ALOutboundMessageRuntime.Clock): Promise<boolean>;
    /** Whether its origin signed the frame, past its deadline too: it records no verdict, so nothing is admitted by it. */
    isSignedByItsOrigin(message: ALMessage, nowEpochMs: number): Promise<boolean>;
    getVerifiedSignature(message: ALMessage): boolean;
}
