import { isApiUnreachable, isTemporaryApiFailure } from '@shared-web/browser/api/read-api-view.ts';
import { toApiFailureMessage } from '@shared-web/browser/api/to-api-failure-message.ts';
import type { RallarFacade } from '@shared-web/browser/rallar.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { leaveTown } from '../leave-current-town.ts';

interface UntoldLeave {
    readonly town: GroupRef;
    readonly clientId: string;
}

/** Takes a registered player out of their town, also while no server can be told; it is told later (D1205). */
export class TownLeave {
    private readonly browser: RallarFacade;
    private readonly lifetime: AbortSignal;
    private untold: UntoldLeave | undefined;
    /** Settles with the latest telling, and never rejects. */
    private telling: Promise<void> = Promise.resolve();

    constructor(browser: RallarFacade, lifetime: AbortSignal) {
        this.browser = browser;
        this.lifetime = lifetime;
    }

    /** The platform still names the town until the server is told; the page shows its player outside it. */
    isLeft(town: GroupRef): boolean {
        return this.untold !== undefined && isSameGroupRef(this.untold.town, town);
    }

    /** For a sign-out, for a player who chose a town again, and for a page whose connection another tab took. */
    forget(): void {
        this.untold = undefined;
    }

    /** Answers whether the server knows of it; one that does not is told by `tell`. */
    async leave(town: GroupRef): Promise<'told' | 'untold'> {
        const clientId = this.browser.session()?.clientId;
        if (clientId && !this.browser.ws.status().isOpen) {
            this.untold = { town, clientId };
            return 'untold';
        }
        let hasEnded = false;
        const stopWatching = this.browser.ws.onLifecycle(({ kind }) => {
            hasEnded ||= kind === 'disconnected';
        }, { emitCurrent: false });
        try {
            await leaveTown(this.browser, town, this.lifetime);
            return 'told';
        }
        catch (error) {
            const failure = toError(error);
            // The end of the connection cancels the request. A socket can count as open for a while after the network is lost.
            const isLost = hasEnded || !this.browser.ws.status().isOpen || isApiUnreachable(failure);
            const hasSession = clientId !== undefined && this.browser.session()?.clientId === clientId;
            if (!hasSession || this.lifetime.aborted || !isLost) {
                throw new Error(toApiFailureMessage(failure), { cause: failure });
            }
            this.untold = { town, clientId };
            return 'untold';
        }
        finally {
            stopWatching();
        }
    }

    /** Rejects when the server gave no answer, and is then asked again; a refusal shows the town again. */
    tell(signal: AbortSignal): Promise<void> {
        // A leave that lands after a join would undo it (D1318), so one that still runs is waited for.
        const told = this.telling.then(() => this.tellOnce(signal));
        this.telling = told.catch(() => undefined);
        return told;
    }

    private async tellOnce(signal: AbortSignal): Promise<void> {
        const leave = this.untold;
        if (!leave) {
            return;
        }
        if (leave.clientId === this.browser.session()?.clientId) {
            await this.tellServer(leave, signal);
        }
        this.settle(leave);
    }

    private async tellServer(leave: UntoldLeave, signal: AbortSignal): Promise<void> {
        try {
            await leaveTown(this.browser, leave.town, signal);
        }
        catch (error) {
            const failure = toError(error);
            if (signal.aborted || !this.browser.ws.status().isOpen || isTemporaryApiFailure(failure)) {
                throw failure;
            }
            this.settle(leave);
            throw new TownLeaveRefusedError(failure);
        }
    }

    private settle(leave: UntoldLeave): void {
        if (this.untold === leave) {
            this.untold = undefined;
        }
    }
}

/** The server's refusal of a leave, whose reason its player reads. */
export class TownLeaveRefusedError extends Error {
    constructor(cause: Error) {
        super(toApiFailureMessage(cause), { cause });
    }
}
