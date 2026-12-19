import type { BrowserServerClock } from '@shared-web/browser/connection/server-clock/browser-server-clock.ts';
import { computeIsNewerPlatformBuild, decodePlatformBuild, type PlatformBuild } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { Try } from '@shared/resilience/Either.ts';

import { getPageBuild } from './page-build.ts';
import type { RallarPageReloadFacade, RallarPageReloadSignal } from './rallar-page-reload-facade.ts';

export namespace BrowserPageReload {
    export interface Input {
        readonly pageBuild: PlatformBuild | null;
        /**
         * This tab's sessionStorage, which outlives a reload: it remembers the last server build signalled, so a page
         * that reloads onto the same old bundle is not signalled again.
         */
        readonly tabStorage: Pick<Storage, 'getItem' | 'setItem'>;
    }

    /** The page's reload state as the transport runtime holds it: the public facade, and the sink its connects feed. */
    export interface Port {
        readonly facade: RallarPageReloadFacade;
        readonly serverBuildSink: BrowserServerClock.ServerBuildSink;
    }
}

const SIGNALLED_SERVER_BUILD_KEY = 'rallar.page-reload.signalled-server-build';

/** The page's reload state: one per page, fed by each connect's server clock. */
export class BrowserPageReload implements BrowserPageReload.Port {
    readonly #input: BrowserPageReload.Input;
    readonly #signals = new SynchronousNotifications<RallarPageReloadSignal>((error) => {
        console.error('Error notifying Rallar page reload listener', error);
    });
    #serverBuild: PlatformBuild | null = null;
    /** Read from the tab on the first server build; undefined until then. */
    #signalledServerBuild: PlatformBuild | null | undefined;

    readonly facade: RallarPageReloadFacade = {
        state: () => ({ stale: this.#toSignal(this.#serverBuild) }),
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
        this.#writeSignalledServerBuild(signal.serverBuild);
        this.#signals.publishLatest(signal);
    };

    constructor(input: BrowserPageReload.Input) {
        this.#input = input;
    }

    /** A tab that cannot remember, or holds something else under the key, remembers nothing. */
    #readSignalledServerBuild(): PlatformBuild | null {
        if (this.#signalledServerBuild === undefined) {
            this.#signalledServerBuild = Try.compute(() => {
                const stored = this.#input.tabStorage.getItem(SIGNALLED_SERVER_BUILD_KEY);
                if (stored === null) {
                    return null;
                }
                const value: ApiJsonValue = JSON.parse(stored);
                return decodePlatformBuild(value) ?? null;
            }).fold(() => null, (build) => build);
        }
        return this.#signalledServerBuild;
    }

    /** Remembered for this page even when the tab refuses it: then only a reload can signal the same build again. */
    #writeSignalledServerBuild(build: PlatformBuild): void {
        this.#signalledServerBuild = build;
        Try.compute(() => this.#input.tabStorage.setItem(SIGNALLED_SERVER_BUILD_KEY, JSON.stringify(build)));
    }

    /** A build of null on either side never signals (D1116 Q1). */
    #toSignal(serverBuild: PlatformBuild | null): RallarPageReloadSignal | null {
        const { pageBuild } = this.#input;
        return pageBuild !== null && serverBuild !== null && computeIsNewerPlatformBuild(serverBuild, pageBuild)
            ? { reason: 'server-build-newer', pageBuild, serverBuild }
            : null;
    }
}

export function createDefaultBrowserPageReload(): BrowserPageReload {
    return new BrowserPageReload({
        pageBuild: getPageBuild(),
        tabStorage: {
            getItem: (key) => window.sessionStorage.getItem(key),
            setItem: (key, value) => window.sessionStorage.setItem(key, value)
        }
    });
}
