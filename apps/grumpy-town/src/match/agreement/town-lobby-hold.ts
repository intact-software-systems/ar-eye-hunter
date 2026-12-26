import { TownAgreementWait } from './town-agreement-wait.ts';

/**
 * A page can host without a match, because it was loaded again. The others may still have one and show it, so a new
 * lobby counts only after they have all answered it and showed none for the whole wait, or when the host's own player
 * asked for one.
 */
export class TownLobbyHold {
    private readonly wait = new TownAgreementWait();
    private requested = false;

    request(): void {
        this.requested = true;
    }

    observe(answeredByOthers: boolean, now: number): void {
        if (answeredByOthers) {
            this.wait.observe(true, now);
        }
        else {
            this.wait.interrupt();
        }
    }

    get holds(): boolean {
        return !this.requested && !this.wait.inVain;
    }
}
