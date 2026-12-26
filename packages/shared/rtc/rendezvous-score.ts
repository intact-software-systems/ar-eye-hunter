import { fnv1a32 } from '../encoding/fnv1a32.ts';

/**
 * Deterministic rendezvous scoring shared by RTT-reporting peer selection and
 * bootstrap peer selection. Scores depend only on (groupKey, localSessionId,
 * peerSessionId), so every session computes the same ranking for itself
 * without coordination, and different sessions get de-correlated rankings.
 */
export function rendezvousScore(
    localSessionId: string,
    peerSessionId: string,
    groupKey = ''
): string {
    return `${fnv1a32(`${groupKey}:${localSessionId}:${peerSessionId}`)}`.padStart(10, '0');
}
