import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';

export namespace ArenaLaneSnapshotPublisher {
    export interface Input {
        /** The network generation of the match whose arena is sent; no send starts after it ended. */
        readonly generation: number;
        /** The arena to send now, or undefined while the page has none to send. */
        readonly readSnapshot: () => ArenaSnapshot | undefined;
        readonly sendSnapshot: (snapshot: ArenaSnapshot) => Promise<void>;
        /** Runs a send whose failure the page's diagnostics show. */
        readonly runBestEffortNetworkTask: (task: () => Promise<void>, generation: number) => void;
    }
}

/**
 * Sends the director's arena to the players over the snapshot lane, which waits up to a second for a lane to open.
 * Nothing waits for a send, so the page judges the next hit meanwhile (D1299). One send runs at a time, and what
 * changes during it goes out in one more, which reads the arena as it starts, so no older arena follows a newer one.
 */
export class ArenaLaneSnapshotPublisher {
    private readonly input: ArenaLaneSnapshotPublisher.Input;
    private sending = false;
    /** Whether the arena changed since the running send read it. */
    private changed = false;

    constructor(input: ArenaLaneSnapshotPublisher.Input) {
        this.input = input;
    }

    publish(): void {
        if (this.sending) {
            this.changed = true;
            return;
        }
        this.input.runBestEffortNetworkTask(() => this.sendNewest(), this.input.generation);
    }

    private async sendNewest(): Promise<void> {
        const snapshot = this.input.readSnapshot();
        if (!snapshot) {
            return;
        }
        this.sending = true;
        try {
            await this.input.sendSnapshot(snapshot);
        }
        finally {
            this.sending = false;
            if (this.changed) {
                this.changed = false;
                this.publish();
            }
        }
    }
}
