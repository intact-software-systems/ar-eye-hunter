import type { RallarUnsubscribe } from '@shared-web/browser/rallar-shared-contracts.ts';
import type { PlatformBuild } from '@shared/api/api-config.ts';

/** The server runs a build committed after the page's own. */
export interface RallarPageReloadServerBuildNewerSignal {
    readonly reason: 'server-build-newer';
    readonly pageBuild: PlatformBuild;
    readonly serverBuild: PlatformBuild;
}

/**
 * A page of another build reclaimed this page's ALM storage, which this page then refuses: its stores answer the
 * storage failure `superseded`. A reclaim compares no builds, so it signals a page built without one too.
 */
export interface RallarPageReloadStorageReclaimedSignal {
    readonly reason: 'storage-reclaimed';
    readonly pageBuild: PlatformBuild | null;
}

/** Why the platform tells this page to reload. */
export type RallarPageReloadSignal = RallarPageReloadServerBuildNewerSignal | RallarPageReloadStorageReclaimedSignal;

export interface RallarPageReloadState {
    /**
     * Why this page is out of date now, or null while nothing says so; it stays set after the one signal. Reclaimed
     * storage stays for the page's life and is named before a newer server build, which ends when the server runs the
     * page's build again.
     */
    readonly stale: RallarPageReloadSignal | null;
}

export type RallarPageReloadListener = (signal: RallarPageReloadSignal) => void | Promise<void>;

/**
 * The platform's word that this page is out of date. Messaging keeps running; the app decides when to reload. It
 * signals a server build committed after the last one signalled in this tab, a reload included (none yet: any build
 * newer than the page's), so a page that reloads onto the same old bundle hears nothing more until a later server
 * build. It signals reclaimed storage once per page build in a tab, a reload included: two tabs on two bundles reclaim
 * each other at every load, so an app that reloads on each signal would not stop. A reload onto another bundle is
 * signalled at its own first reclaim. A tab that cannot remember a signal, its sessionStorage denied, is never
 * signalled, since each reload would signal it again. `state()` still answers whether it is stale.
 */
export interface RallarPageReloadFacade {
    state(): RallarPageReloadState;
    /**
     * A later subscriber hears no earlier signal, and a signal stated with no listener is not stated again: subscribe
     * before `rallar.connect()`, or read `state()`.
     */
    onSignal(listener: RallarPageReloadListener): RallarUnsubscribe;
}
