import {
    clearCourtAlertClick,
    COURT_ALERT_OPENED,
    readCourtAlertClick
} from '@shared-web/browser/rooms/events/court-alert-click.ts';
import { readCourtAlertLaunch } from '@shared-web/browser/rooms/events/court-alert-notification.ts';
import { isCourtAlertStorageUnavailable } from '@shared-web/browser/rooms/events/is-court-alert-storage-unavailable.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { CourtAlertMessage } from '@shared/api/room-events/court-alert-message.ts';
import { toError } from '@shared/resilience/to-error.ts';

interface PickupRecovery {
    readonly lobby: GroupRef;
    readonly event: Pick<RallarRoomEvent, 'getState' | 'refresh'>;
    readonly signal: AbortSignal;
    readonly reportError: (message: string) => void;
}

export function followPickupAlert({ lobby, event, signal, reportError }: PickupRecovery) {
    const scope = new URL('./', location.href).href;
    let opened = readLaunch(lobby);
    let generation = 0;
    let dismissedThrough = 0;
    async function refresh(): Promise<void> {
        const current = ++generation;
        const stored = await readStoredClick(scope, lobby);
        if (signal.aborted || current !== generation) {
            return;
        }
        opened = resolveClick(stored, readLaunch(lobby), dismissedThrough);
        if (opened) {
            await event.refresh();
        }
    }
    const recover = () => {
        void refresh().catch(() => reportError('Could not recover the court alert.'));
    };
    subscribeToClicks(recover, signal);

    return {
        current: () => opened,
        refresh,
        async dismiss() {
            if (!opened || event.getState().error || event.getState().retryPending) {
                return;
            }
            const dismissed = opened;
            await clearStoredClick(scope, dismissed);
            if (signal.aborted) {
                return;
            }
            // Refresh can observe the old cache during deletion or after a failed delete.
            dismissedThrough = Math.max(dismissedThrough, dismissed.offerRevision);
            opened = resolveClick(opened, dismissLaunch(dismissed), dismissedThrough);
        }
    };
}

function readLaunch(lobby: GroupRef) {
    const launch = readCourtAlertLaunch(new URL(location.href));
    return launch && isSameGroupRef(lobby, launch.lobby) ? launch : null;
}

function dismissLaunch(dismissed: CourtAlertMessage) {
    const launch = readLaunch(dismissed.lobby);
    if (launch && launch.offerRevision <= dismissed.offerRevision) {
        const url = new URL(location.href);
        url.hash = '';
        history.replaceState(null, '', url);
        return null;
    }
    return launch;
}

async function readStoredClick(scope: string, lobby: GroupRef) {
    try {
        const stored = 'caches' in window ? await readCourtAlertClick(window.caches, scope, lobby) : null;
        return stored && isSameGroupRef(lobby, stored.lobby) ? stored : null;
    }
    catch (error) {
        if (!isCourtAlertStorageUnavailable(toError(error))) {
            throw error;
        }
        return null;
    }
}

async function clearStoredClick(scope: string, dismissed: CourtAlertMessage) {
    // A failed write can leave a previous offer cached. Delete only the observed tag.
    const stored = await readStoredClick(scope, dismissed.lobby);
    if (!stored || stored.offerRevision > dismissed.offerRevision) {
        return;
    }
    try {
        await clearCourtAlertClick(window.caches, scope, stored);
    }
    catch (error) {
        if (!isCourtAlertStorageUnavailable(toError(error))) {
            throw error;
        }
    }
}

function subscribeToClicks(recover: () => void, signal: AbortSignal) {
    navigator.serviceWorker?.addEventListener('message', (message) => {
        if (message.data === COURT_ALERT_OPENED) {
            recover();
        }
    }, { signal });
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
            recover();
        }
    }, { signal });
    window.addEventListener('hashchange', recover, { signal });
}

function resolveClick(stored: CourtAlertMessage | null, launch: CourtAlertMessage | null, dismissedThrough: number) {
    return stored && stored.offerRevision > Math.max(dismissedThrough, launch?.offerRevision ?? 0) ? stored : launch;
}
