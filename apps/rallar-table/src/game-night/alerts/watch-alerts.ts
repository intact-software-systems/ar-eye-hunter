import {
    clearCourtAlertClick,
    COURT_ALERT_OPENED,
    readCourtAlertClick
} from '@shared-web/browser/rooms/events/court-alert-click.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { CourtAlertMessage } from '@shared/api/room-events/court-alert-message.ts';

import { scope } from '../../table-participants.ts';
import { gameNightNavigation } from '../game-night-navigation.ts';

interface WatchAlerts {
    readonly visits: readonly string[];
    readonly signal: AbortSignal;
    readonly pendingClick: { current: boolean; };
    report(failed: boolean): void;
    receive(next: readonly CourtAlertMessage[], clicked: boolean): void;
}

export function watchAlerts({ visits, signal, report, receive, pendingClick }: WatchAlerts) {
    let generation = 0;
    async function recover() {
        const current = ++generation;
        try {
            const cached = await Promise.all(visits.map(readClick));
            if (!signal.aborted && generation === current) {
                report(false);
                const messages = cached.filter((message) => message !== undefined);
                if (messages.length) {
                    receive(messages, pendingClick.current);
                    pendingClick.current = false;
                }
            }
        }
        catch {
            if (!signal.aborted && generation === current) {
                report(true);
            }
        }
    }
    navigator.serviceWorker?.addEventListener('message', (event) => {
        if (event.data === COURT_ALERT_OPENED) {
            // A warm click may arrive while saved visits are still hydrating.
            pendingClick.current = true;
            void recover();
        }
    }, { signal });
    window.addEventListener('hashchange', () => {
        const message = gameNightNavigation.takeAlert();
        if (message) {
            generation++;
            pendingClick.current = false;
            receive([message], true);
        }
    }, { signal });
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
            void recover();
        }
    }, { signal });
    void recover();
}

export async function clearAlertClicks(message: CourtAlertMessage) {
    if (!('caches' in window)) {
        return;
    }
    // A failed write can leave an older offer in cache. Capture its tag before clearing either entry.
    const previous = await readClick(message.lobby.groupId);
    await clearCourtAlertClick(caches, location.origin + '/', message);
    if (previous && previous.offerRevision < message.offerRevision) {
        await clearCourtAlertClick(caches, location.origin + '/', previous);
    }
}

async function readClick(groupId: string) {
    if ('caches' in window) {
        const lobby = { ...scope, groupId };
        const message = await readCourtAlertClick(caches, location.origin + '/', lobby);
        if (message && isSameGroupRef(lobby, message.lobby)) {
            return message;
        }
    }
}
