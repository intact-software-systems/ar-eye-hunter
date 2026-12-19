import type { BrowserPageReload } from '@shared-web/browser/page-reload/browser-page-reload.ts';

/** A page whose reload state hears every build and never signals, as a page built without a build does. */
export const QUIET_PAGE_RELOAD: BrowserPageReload.Port = {
    facade: { state: () => ({ stale: null }), onSignal: () => () => {} },
    serverBuildSink: () => {}
};
