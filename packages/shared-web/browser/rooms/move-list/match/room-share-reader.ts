import type { RoomShare } from '@shared/api/room-move-lists/room-shares.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import type { RallarRoomMoveList } from '../rallar-room-move-list.ts';
import { DueAttempts } from './due-attempts.ts';
import type { RoomShareVersion } from './room-match-state.ts';

const ANSWER_WAIT_MS = 10_000;

export namespace RoomShareReader {
    export interface Dependencies {
        readonly list: Pick<RallarRoomMoveList, 'readShare'>;
        readonly timers: Timers;
        /** `version` is the one that was asked for. Another one can be due by the time of the answer. */
        readonly onShare: (share: RoomShare, version: RoomShareVersion) => void;
    }
}

/**
 * Reads the one version of this seat's share that the match still needs, until it has it. Another version that becomes due
 * ends the read under way, so its answer is never used after a newer one.
 */
export class RoomShareReader {
    private readonly dependencies: RoomShareReader.Dependencies;
    private readonly attempts: DueAttempts<RoomShareVersion>;
    /** The read under way or the last one. Aborted once another version is due or the page closes. */
    private reading = new AbortController();

    constructor(dependencies: RoomShareReader.Dependencies) {
        this.dependencies = dependencies;
        this.attempts = new DueAttempts(dependencies.timers, (version) => this.read(version));
    }

    setDue(version: RoomShareVersion | null): void {
        if (version !== null && !this.attempts.isDue(version)) {
            this.reading.abort();
        }
        this.attempts.setDue(version);
    }

    stop(): void {
        this.setDue(null);
        this.reading.abort();
    }

    private async read(version: RoomShareVersion): Promise<boolean> {
        const { list, onShare } = this.dependencies;
        const reading = new AbortController();
        this.reading = reading;
        const signal = AbortSignal.any([reading.signal, AbortSignal.timeout(ANSWER_WAIT_MS)]);
        try {
            onShare(await list.readShare(version.deal, { signal }), version);
            return true;
        }
        catch (error) {
            if (!reading.signal.aborted) {
                console.warn('A room match could not read its share yet', error);
            }
            return false;
        }
    }
}
