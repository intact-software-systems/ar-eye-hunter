export interface EdgeTrialChurnInput<Player> {
    /** 0 keeps the room as it formed. */
    readonly churnEveryMs: number;
    readonly endAtMs: number;
    /** The seeded sequence of the run. Each leave takes the next draw, so a seed names its leavers. */
    readonly random: () => number;
    readonly nowMs: () => number;
    readonly waitUntil: (atMs: number) => Promise<void>;
    /** The players of whom one may leave now. */
    readonly getLeavers: () => readonly Player[];
    readonly leave: (leaver: Player) => Promise<void>;
    readonly join: () => Promise<void>;
}

/** Lets a player leave and another join by turns, one each interval, until `endAtMs`. */
export async function runEdgeTrialChurn<Player>(input: EdgeTrialChurnInput<Player>): Promise<void> {
    const { churnEveryMs, endAtMs, random, nowMs, waitUntil, getLeavers, leave, join } = input;
    let leaves = true;
    while (churnEveryMs > 0 && nowMs() + churnEveryMs < endAtMs) {
        const nextAtMs = nowMs() + churnEveryMs;
        if (leaves) {
            const leavers = getLeavers();
            await leave(leavers[Math.floor(random() * leavers.length)]!);
        }
        else {
            await join();
        }
        leaves = !leaves;
        await waitUntil(nextAtMs);
    }
    await waitUntil(endAtMs);
}
