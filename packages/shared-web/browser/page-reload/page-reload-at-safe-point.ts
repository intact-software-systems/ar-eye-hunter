import type { RallarUnsubscribe } from '@shared-web/browser/rallar-shared-contracts.ts';
import { Try } from '@shared/resilience/Either.ts';

import type { RallarPageReloadFacade } from './rallar-page-reload-facade.ts';

export namespace PageReloadAtSafePoint {
    export interface Input {
        /** Subscribed at once: start this when the page is composed, before `rallar.connect()`. */
        readonly pageReload: Pick<RallarPageReloadFacade, 'onSignal'>;
        /** In a page, `window.location.reload()`. */
        readonly reload: () => void;
        /**
         * This tab's sessionStorage, which outlives a reload: it marks the reload this primitive starts, so the page it
         * opens knows a signal reloaded it. A tab that refuses its storage marks nothing.
         */
        readonly tabStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
    }
}

const SIGNALLED_RELOAD_KEY = 'rallar.page-reload.signalled-reload';

/**
 * Reloads the page once, at the first safe point its app states after the platform signalled it out of date (D1116
 * Q6). It reloads on the signal and never on `state()`: a page reloaded onto the same old bundle is still stale but
 * not signalled again, so a reload on `state()` would not stop. Either reason reloads. The app states whether it is at
 * a safe point at every change of the state its check reads; until its first statement the page is not.
 */
export class PageReloadAtSafePoint {
    readonly #input: PageReloadAtSafePoint.Input;
    readonly #unsubscribe: RallarUnsubscribe;
    readonly #openedBySignal: boolean;
    #signalled = false;
    #safe = false;
    #done = false;

    /** One per page: it reads and clears the mark the tab's previous page left at its signalled reload. */
    constructor(input: PageReloadAtSafePoint.Input) {
        this.#input = input;
        this.#openedBySignal = readSignalledReloadMark(input.tabStorage);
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
     * Whether this page was opened by a reload this primitive started on a signal in the tab before it. A reload by
     * hand, a first load, or a reload after a signalled one is not, and neither is any page in a tab that refuses its
     * storage. An app that keeps something in the tab only for a signalled reload honours it only here.
     */
    wasOpenedBySignal(): boolean {
        return this.#openedBySignal;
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
        Try.compute(() => this.#input.tabStorage.setItem(SIGNALLED_RELOAD_KEY, 'signalled'));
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

/** The tab's mark, cleared once read, so a later reload by hand is not taken for a signalled one. */
function readSignalledReloadMark(tabStorage: PageReloadAtSafePoint.Input['tabStorage']): boolean {
    return Try.compute(() => {
        const marked = tabStorage.getItem(SIGNALLED_RELOAD_KEY) !== null;
        tabStorage.removeItem(SIGNALLED_RELOAD_KEY);
        return marked;
    }).fold(() => false, (marked) => marked);
}

export function startPageReloadAtSafePoint(input: PageReloadAtSafePoint.Input): PageReloadAtSafePoint {
    return new PageReloadAtSafePoint(input);
}

/** The page's own reload, for an app's composition root. */
export function startDefaultPageReloadAtSafePoint(
    pageReload: PageReloadAtSafePoint.Input['pageReload']
): PageReloadAtSafePoint {
    return startPageReloadAtSafePoint({
        pageReload,
        reload: () => window.location.reload(),
        tabStorage: {
            getItem: (key) => sessionStorage.getItem(key),
            setItem: (key, value) => sessionStorage.setItem(key, value),
            removeItem: (key) => sessionStorage.removeItem(key)
        }
    });
}
