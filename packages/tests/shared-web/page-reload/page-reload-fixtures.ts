import type { BrowserPageReload } from '@shared-web/browser/page-reload/browser-page-reload.ts';
import type {
    RallarPageReloadFacade,
    RallarPageReloadListener,
    RallarPageReloadSignal
} from '@shared-web/browser/page-reload/rallar-page-reload-facade.ts';

/** A page whose reload state hears every build and storage event and never signals. */
export const QUIET_PAGE_RELOAD: BrowserPageReload.Port = {
    facade: { state: () => ({ stale: null }), onSignal: () => () => {} },
    serverBuildSink: () => {},
    storageSink: () => {}
};

export const SERVER_BUILD_NEWER: RallarPageReloadSignal = {
    reason: 'server-build-newer',
    pageBuild: { id: 'a'.repeat(40), committedAtEpochMs: 1_000 },
    serverBuild: { id: 'b'.repeat(40), committedAtEpochMs: 2_000 }
};

/** A page reload facade the test signals by hand, to every listener subscribed at that moment. */
export function createSignallingPageReload(): Pick<RallarPageReloadFacade, 'onSignal'> & {
    signal(signal?: RallarPageReloadSignal): void;
} {
    const listeners = new Set<RallarPageReloadListener>();
    return {
        onSignal: (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        signal: (signal = SERVER_BUILD_NEWER) => {
            for (const listener of [...listeners]) {
                void listener(signal);
            }
        }
    };
}
