import type { BrowserServerClock } from '@shared-web/browser/connection/server-clock/browser-server-clock.ts';
import type { ALStorageEvent, ALStorageEventSink } from '@shared/alm/storage/al-storage-event.ts';
import { computeIsNewerPlatformBuild, decodePlatformBuild, type PlatformBuild } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { Try } from '@shared/resilience/Either.ts';

import { getPageBuild } from './page-build.ts';
import type {
    RallarPageReloadFacade,
    RallarPageReloadServerBuildNewerSignal,
    RallarPageReloadSignal,
    RallarPageReloadStorageReclaimedSignal
} from './rallar-page-reload-facade.ts';

export namespace BrowserPageReload {
    export interface Input {
        readonly pageBuild: PlatformBuild | null;
        /**
         * This tab's sessionStorage, which outlives a reload: it remembers the last server build signalled and the page
         * build last signalled reclaimed storage, so a page that reloads onto the same old bundle is not signalled again.
         * A tab that cannot remember is never signalled: each reload onto the old bundle would signal it again.
         */
        readonly tabStorage: Pick<Storage, 'getItem' | 'setItem'>;
    }

    /** The page's reload state as the transport runtime holds it: the public facade, and the sinks its connects feed. */
    export interface Port {
        readonly facade: RallarPageReloadFacade;
        readonly serverBuildSink: BrowserServerClock.ServerBuildSink;
        /** Every event of a connect's `storage` port; only a store's failure `superseded` is read. */
        readonly storageSink: ALStorageEventSink;
    }
}

const SIGNALLED_SERVER_BUILD_KEY = 'rallar.page-reload.signalled-server-build';
/** Holds the page build signalled, as JSON: `null` for a local build. */
const SIGNALLED_STORAGE_RECLAIM_KEY = 'rallar.page-reload.signalled-storage-reclaim';

/** The page's reload state: one per page, fed by each connect's server clock and storage port. */
export class BrowserPageReload implements BrowserPageReload.Port {
    readonly #input: BrowserPageReload.Input;
    readonly #signals = new SynchronousNotifications<RallarPageReloadSignal>((error) => {
        console.error('Error notifying Rallar page reload listener', error);
    });
    #serverBuild: PlatformBuild | null = null;
    /** Read from the tab on the first server build; undefined until then. */
    #signalledServerBuild: PlatformBuild | null | undefined;
    /** Set by the first store that states `superseded`; the page refuses its storage from then on. */
    #storageReclaim: RallarPageReloadStorageReclaimedSignal | null = null;

    readonly facade: RallarPageReloadFacade = {
        state: () => ({ stale: this.#storageReclaim ?? this.#toSignal(this.#serverBuild) }),
        onSignal: (listener) => {
            const subscription = this.#signals.subscribe(listener);
            return () => subscription.unsubscribe();
        }
    };

    /** Each build a connect's server clock adopts; a build no later than the last one signalled stays quiet. */
    readonly serverBuildSink: BrowserServerClock.ServerBuildSink = (build) => {
        this.#serverBuild = build;
        const signal = this.#toSignal(build);
        const signalled = this.#readSignalledServerBuild();
        if (signal === null || (signalled !== null && !computeIsNewerPlatformBuild(signal.serverBuild, signalled))) {
            return;
        }
        if (this.#rememberSignalledServerBuild(signal.serverBuild)) {
            this.#signals.publishLatest(signal);
        }
    };

    /**
     * The first store to state that another build reclaimed the page's storage signals, once per page build in a tab
     * (D1116 Q4): a reload onto the bundle already signalled stays quiet.
     */
    readonly storageSink: ALStorageEventSink = (event) => {
        if (this.#storageReclaim !== null || !isStorageSuperseded(event)) {
            return;
        }
        const { pageBuild } = this.#input;
        const signal: RallarPageReloadStorageReclaimedSignal = { reason: 'storage-reclaimed', pageBuild };
        this.#storageReclaim = signal;
        const signalledBuild = JSON.stringify(pageBuild);
        if (this.#readTabItem(SIGNALLED_STORAGE_RECLAIM_KEY) === signalledBuild) {
            return;
        }
        if (this.#rememberInTab(SIGNALLED_STORAGE_RECLAIM_KEY, signalledBuild)) {
            this.#signals.publishLatest(signal);
        }
    };

    constructor(input: BrowserPageReload.Input) {
        this.#input = input;
    }

    /** A tab that cannot remember, or holds something else under the key, remembers nothing. */
    #readSignalledServerBuild(): PlatformBuild | null {
        if (this.#signalledServerBuild === undefined) {
            const stored = this.#readTabItem(SIGNALLED_SERVER_BUILD_KEY);
            this.#signalledServerBuild = stored === null ? null : Try.compute(() => {
                const value: ApiJsonValue = JSON.parse(stored);
                return decodePlatformBuild(value) ?? null;
            }).fold(() => null, (build) => build);
        }
        return this.#signalledServerBuild;
    }

    /** Remembered for this page even when the tab refuses it, which then signals nothing. */
    #rememberSignalledServerBuild(build: PlatformBuild): boolean {
        this.#signalledServerBuild = build;
        return this.#rememberInTab(SIGNALLED_SERVER_BUILD_KEY, JSON.stringify(build));
    }

    /** A tab whose storage refuses to be read remembers nothing. */
    #readTabItem(key: string): string | null {
        return Try.compute(() => this.#input.tabStorage.getItem(key)).fold(() => null, (stored) => stored);
    }

    /** Whether the tab holds the value once written: a tab that refuses the write or the read back forgets it. */
    #rememberInTab(key: string, value: string): boolean {
        Try.compute(() => this.#input.tabStorage.setItem(key, value));
        return this.#readTabItem(key) === value;
    }

    /** A build of null on either side never signals (D1116 Q1). */
    #toSignal(serverBuild: PlatformBuild | null): RallarPageReloadServerBuildNewerSignal | null {
        const { pageBuild } = this.#input;
        return pageBuild !== null && serverBuild !== null && computeIsNewerPlatformBuild(serverBuild, pageBuild)
            ? { reason: 'server-build-newer', pageBuild, serverBuild }
            : null;
    }
}

function isStorageSuperseded(event: ALStorageEvent): boolean {
    return event.kind === 'health' && event.status === 'failing' && event.lastFailure?.cause === 'superseded';
}

export function createDefaultBrowserPageReload(): BrowserPageReload {
    return new BrowserPageReload({
        pageBuild: getPageBuild(),
        tabStorage: {
            getItem: (key) => sessionStorage.getItem(key),
            setItem: (key, value) => sessionStorage.setItem(key, value)
        }
    });
}
