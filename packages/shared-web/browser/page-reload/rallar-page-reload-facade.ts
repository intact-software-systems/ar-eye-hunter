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
 * The platform's word that this page is out of date. Messaging keeps running; the app decides when to reload. It
 * signals a server build committed after the last one signalled in this tab, a reload included (none yet: any build
 * newer than the page's), so a page that reloads onto the same old bundle hears nothing more until a later server
 * build; `state()` still answers whether it is stale.
 */
export interface RallarPageReloadFacade {
    state(): RallarPageReloadState;
    /**
     * A later subscriber hears no earlier signal, and a signal stated with no listener is not stated again: subscribe
     * before `rallar.connect()`, or read `state()`.
     */
    onSignal(listener: RallarPageReloadListener): RallarUnsubscribe;
}
