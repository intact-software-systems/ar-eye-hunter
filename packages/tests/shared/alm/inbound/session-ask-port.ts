import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALPeerControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALSeqRange } from '@shared/al-contracts/al-runtime.ts';

/**
 * The one place the tests read what a session asked its sender to send again: the ranges the control messages it sent
 * name. Today a gap NACK and its repair request; slice 3 of #1195 replaces the pair with one report, and this reads
 * that report's missing ranges instead.
 */
export function toAskedRanges(sent: readonly ALMessage[]): readonly ALSeqRange[] {
    return sent.flatMap((msg) => {
        const control = decodeALPeerControlMessage(msg).right;
        const asks = (control?.type === 'nack' && control.payload.reason === 'gap') ||
            (control?.type === 'repair' && control.payload.reason === 'missing-seq');
        return asks ? control.payload.missingRanges ?? [] : [];
    });
}
