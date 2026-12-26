import { TOWN_MATCH_CHECKPOINT_LEAD_MS } from './town-match-recovery-window.ts';

/**
 * Tells when a page has waited too long for an agreement under one host. The recovery window's own clock runs from the
 * last confirmation of an active round; this one also covers a lobby and a page without any state.
 */
export class TownAgreementWait {
    private startedAt: number | undefined;
    private ended = false;

    /** The wait passed without an agreement: what this page holds is not what the host goes on with. */
    get inVain(): boolean {
        return this.ended;
    }

    observe(waiting: boolean, now: number): void {
        this.startedAt = waiting ? this.startedAt ?? now : undefined;
        this.ended ||= this.startedAt !== undefined && now - this.startedAt >= TOWN_MATCH_CHECKPOINT_LEAD_MS;
    }

    /** The players agreed, or another host has to be given its own time. */
    restart(): void {
        this.startedAt = undefined;
        this.ended = false;
    }
}
