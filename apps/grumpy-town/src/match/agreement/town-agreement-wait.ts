import type { TownMatchFrame } from '../match-protocol.ts';
import type { TownCheckpoint } from './match-checkpoints.ts';
import { TOWN_MATCH_CHECKPOINT_LEAD_MS } from './town-match-recovery-window.ts';

/**
 * Tells when a page has waited too long for an agreement under one host. The recovery window's own clock runs from the
 * last confirmation of an active round; this one also covers a lobby and a page without any state.
 */
export class TownAgreementWait {
    private startedAt: number | undefined;
    private ended = false;
    private turnedAway = false;
    private hostHadItsWait = false;

    /** The wait passed without an agreement: what this page holds is not what the host goes on with. */
    get inVain(): boolean {
        return this.ended;
    }

    /** The host proposes another match although this page's has not ended. */
    get hostInOtherMatch(): boolean {
        return this.turnedAway;
    }

    observe(waiting: boolean, now: number): void {
        this.startedAt = waiting ? this.startedAt ?? now : undefined;
        this.ended ||= this.startedAt !== undefined && now - this.startedAt >= TOWN_MATCH_CHECKPOINT_LEAD_MS;
    }

    /**
     * Under one appointment, only a host whose page was loaded again leaves a match that has not ended, or numbers the
     * next one below it: its device's clock was set back.
     */
    observeHostMatch(
        known: TownCheckpoint | undefined,
        { epoch, matchId, sequence }: Pick<TownMatchFrame, 'epoch' | 'matchId' | 'sequence'>
    ): void {
        this.turnedAway = known !== undefined && known.epoch === epoch && known.state.matchId !== matchId &&
            (sequence < known.sequence || (known.state.phase !== 'finished' && known.state.phase !== 'interrupted'));
        if (this.turnedAway && !this.hostHadItsWait) {
            this.hostHadItsWait = true;
            // The host gets the whole wait to see this page's state, whatever the page waited for before.
            this.interrupt();
        }
    }

    /** The time so far does not count. */
    interrupt(): void {
        this.startedAt = undefined;
        this.ended = false;
    }

    /** The players agreed, or another host has to be given its own time. */
    restart(): void {
        this.interrupt();
        this.turnedAway = false;
        this.hostHadItsWait = false;
    }
}
