import { isLaterCheckpoint, sameCheckpoint } from './checkpoint-policy.ts';
import type { TownCheckpointIdentity } from './match-checkpoints.ts';

/** Each player's latest acknowledgement of a proposal not seen here yet: direct links keep no order between senders. */
export class EarlyAcknowledgements {
    private readonly latest = new Map<string, TownCheckpointIdentity>();

    note(sessionId: string, checkpoint: TownCheckpointIdentity): void {
        const earlier = this.latest.get(sessionId);
        if (!earlier || isLaterCheckpoint(checkpoint, earlier)) {
            this.latest.set(sessionId, checkpoint);
        }
    }

    getSessionIds(checkpoint: TownCheckpointIdentity): readonly string[] {
        return [...this.latest].filter(([, acknowledged]) => sameCheckpoint(acknowledged, checkpoint))
            .map(([sessionId]) => sessionId);
    }

    clear(): void {
        this.latest.clear();
    }
}
