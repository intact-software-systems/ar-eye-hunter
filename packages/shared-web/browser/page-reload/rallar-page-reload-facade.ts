import type { RallarUnsubscribe } from '@shared-web/browser/rallar-shared-contracts.ts';
import type { PlatformBuild } from '@shared/api/api-config.ts';

/** Why the platform tells this page to reload: the server runs a build committed after the page's own. */
export interface RallarPageReloadSignal {
    readonly reason: 'server-build-newer';
    readonly pageBuild: PlatformBuild;
    readonly serverBuild: PlatformBuild;
}

export interface RallarPageReloadState {
    /** Why this page is out of date now, or null while nothing says so; it stays set after the one signal. */
    readonly stale: RallarPageReloadSignal | null;
}

export type RallarPageReloadListener = (signal: RallarPageReloadSignal) => void | Promise<void>;

/**
 * The platform's word that this page is out of date. Messaging keeps running; the app decides when to reload. A
 * signal is stated once per server build per tab, a reload included, so a page that reloads onto the same old
 * bundle hears nothing more until a later server build; `state()` still answers whether it is stale.
 */
export interface RallarPageReloadFacade {
    state(): RallarPageReloadState;
    /** Never replays a signal already stated in this tab. */
    onSignal(listener: RallarPageReloadListener): RallarUnsubscribe;
}
