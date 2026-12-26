import { TownAgreementWait } from './town-agreement-wait.ts';

export namespace TownLobbyHold {
    export interface Observation {
        readonly isHost: boolean;
        readonly hasMatch: boolean;
        readonly isAlone: boolean;
    }
}

/**
 * A page can host without a match, because it was loaded again. The others may still have one, so it opens a new lobby
 * only after another player was there for the whole wait and showed none, or when its own player asks for one.
 */
export class TownLobbyHold {
    private readonly wait = new TownAgreementWait();
    private requested = false;

    request(): void {
        this.requested = true;
    }

    observe({ isHost, hasMatch, isAlone }: TownLobbyHold.Observation, now: number): void {
        if (!isHost || hasMatch || isAlone) {
            this.wait.interrupt();
        }
        else {
            this.wait.observe(true, now);
        }
    }

    holds({ isHost, hasMatch }: TownLobbyHold.Observation): boolean {
        return isHost && !hasMatch && !this.requested && !this.wait.inVain;
    }
}
