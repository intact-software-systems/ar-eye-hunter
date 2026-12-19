import type { RallarUnsubscribe } from '@shared-web/browser/rallar-shared-contracts.ts';

import type { RallarPageReloadFacade } from './rallar-page-reload-facade.ts';

export namespace PageReloadAtSafePoint {
    export interface Input {
        /** Subscribed at once: start this when the page is composed, before `rallar.connect()`. */
        readonly pageReload: Pick<RallarPageReloadFacade, 'onSignal'>;
        /** In a page, `window.location.reload()`. */
        readonly reload: () => void;
    }
}

/**
 * Reloads the page once, at the first safe point its app states after the platform signalled it out of date (D1116
 * Q6). It reloads on the signal and never on `state()`: a page reloaded onto the same old bundle is still stale but
 * not signalled again, so a reload on `state()` would not stop. Either reason reloads. The app states whether it is at
 * a safe point at every change of the state its check reads; until its first statement the page is not.
 */
export class PageReloadAtSafePoint {
    readonly #input: PageReloadAtSafePoint.Input;
    readonly #unsubscribe: RallarUnsubscribe;
    #signalled = false;
    #safe = false;
    #done = false;

    constructor(input: PageReloadAtSafePoint.Input) {
        this.#input = input;
        this.#unsubscribe = input.pageReload.onSignal(() => {
            this.#signalled = true;
            this.#reloadWhenDue();
        });
    }

    /** The app's safe-point check, stated at each change of what it reads; reloads when the page holds a signal. */
    reloadIfSafe(safe: boolean): void {
        this.#safe = safe;
        this.#reloadWhenDue();
    }

    /**
     * Whether the page holds a signal it has not reloaded on. The signal is stated once, to the subscribers present
     * then, so an app that must prepare its reload first, such as a director handing over its room, asks here.
     */
    isSignalled(): boolean {
        return this.#signalled && !this.#done;
    }

    /**
     * A moment the app knows is safe but its check does not hold, such as its player's step out of a match result into
     * the next match (D1116 Q8): reloads when the page holds a signal and answers whether it did. The check is unchanged.
     */
    reloadIfSignalled(): boolean {
        if (this.#done || !this.#signalled) {
            return false;
        }
        this.stop();
        this.#input.reload();
        return true;
    }

    /** Ends the subscription; a signal already held never reloads. */
    stop(): void {
        this.#done = true;
        this.#unsubscribe();
    }

    #reloadWhenDue(): void {
        if (this.#safe) {
            this.reloadIfSignalled();
        }
    }
}

export function startPageReloadAtSafePoint(input: PageReloadAtSafePoint.Input): PageReloadAtSafePoint {
    return new PageReloadAtSafePoint(input);
}

/** The page's own reload, for an app's composition root. */
export function startDefaultPageReloadAtSafePoint(
    pageReload: PageReloadAtSafePoint.Input['pageReload']
): PageReloadAtSafePoint {
    return startPageReloadAtSafePoint({ pageReload, reload: () => window.location.reload() });
}
