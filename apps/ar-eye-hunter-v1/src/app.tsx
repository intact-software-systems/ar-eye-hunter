import { useEffect, useState } from 'react';

import { GuestSeatEndedNotice } from '@shared-react/disconnection/guest-seat-ended-notice.tsx';
import { TabDisconnectionNotice } from '@shared-react/disconnection/tab-disconnection-notice.tsx';
import { useLongReconnect } from '@shared-react/disconnection/use-long-reconnect.ts';
import { usePageReloadAtSafePoint } from '@shared-react/page-reload/use-page-reload-at-safe-point.ts';
import type { PageReloadAtSafePoint } from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';
import { rallar } from '@shared-web/browser/rallar.ts';

import { toArenaMatchStartRefusal } from './arena-ui/arena-match-start.ts';
import { ArenaOperations } from './arena-ui/arena-operations.tsx';
import {
    ArenaHud,
    ArenaPeers,
    ArenaScene,
    useArenaPresentation,
    type ArenaPresentationProps
} from './arena-ui/arena-presentation.tsx';
import { DiagnosticsDrawer } from './arena-ui/diagnostics-drawer.tsx';
import { ArenaMatchOutcome, resolveShownArenaOutcome } from './arena-ui/match-winner-overlay.tsx';
import { PresenceToastStack } from './arena-ui/squad-link-chip.tsx';
import { toArenaDiagnosticsAttributes } from './arena-ui/to-arena-labels.ts';
import { useReturnedArenaOutcome } from './arena-ui/use-returned-arena-outcome.ts';
import type { ArenaPageClock } from './game/arena-page-clock.ts';
import { arenaRoomEntry } from './game/arena-runtime/arena-room-entry.ts';
import { isArenaReloadSafePoint } from './game/arena-runtime/is-arena-reload-safe-point.ts';
import { resolveArenaDisconnection } from './game/arena-runtime/resolve-arena-disconnection.ts';
import { useRallarArena } from './game/arena-runtime/use-rallar-arena.ts';

interface AppProps {
    readonly pageReload: PageReloadAtSafePoint;
    readonly clock: ArenaPageClock;
}

export default function App({ pageReload, clock }: AppProps) {
    const arena = useRallarArena(clock);
    const longReconnect = useLongReconnect(rallar.ws);
    const reconnecting = longReconnect && arena.connectionState === 'connected' && arena.roomId !== undefined;
    const presentation = useArenaPresentation(arena, clock.nowMatchEpochMs);
    const [returnedFrom, writeReturnedFrom] = useReturnedArenaOutcome(pageReload.wasOpenedBySignal());
    const outcome = resolveShownArenaOutcome(presentation.winnerMatch, arena, returnedFrom);
    usePageReloadAtSafePoint(pageReload, isArenaReloadSafePoint({ arena, showsOutcome: outcome !== undefined }));
    const [operationsOpen, setOperationsOpen] = useState(() =>
        window.matchMedia('(pointer: fine) and (min-width: 961px)').matches
    );
    useSignedOutReasonInView(arena.session ? undefined : arena.error, operationsOpen, setOperationsOpen);
    const showScene = useArenaSceneEnabled(operationsOpen && !arena.session && !arena.roomId);
    const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
    const diagnosticsAttributes = toArenaDiagnosticsAttributes(arena, diagnosticsOpen);
    return (
        <main className="app-root" data-operations={operationsOpen ? 'open' : 'closed'} {...diagnosticsAttributes}>
            {showScene
                ? (
                    <ArenaScene
                        arena={arena}
                        presentation={presentation}
                        reconnecting={reconnecting}
                        clock={clock}
                        diagnosticsAttributes={diagnosticsAttributes}
                    />
                )
                : (
                    <div className="arena-blocker">
                        <div className="arena-blocker__panel">Close Ops to preview the arena.</div>
                    </div>
                )}
            <ArenaHud
                arena={arena}
                presentation={presentation}
                reconnecting={reconnecting}
                diagnosticsOpen={diagnosticsOpen}
                onToggleDiagnostics={() => setDiagnosticsOpen((open) => !open)}
                onOpenDiagnostics={() => setDiagnosticsOpen(true)}
            />
            <PresenceToastStack
                notices={arena.presenceNotices}
                startRefusal={operationsOpen ? undefined : toArenaMatchStartRefusal(arena)}
                onDismiss={arena.dismissPresenceNotice}
                onDismissStartRefusal={arena.dismissMatchStartRefusal}
            />
            <button
                type="button"
                className="operations-toggle"
                aria-expanded={operationsOpen}
                onClick={() => setOperationsOpen((open) => !open)}
            >
                {operationsOpen ? 'Close Ops' : 'Ops'}
            </button>
            <ArenaSidePanel arena={arena} presentation={presentation} reconnecting={reconnecting} />
            <GuestSeatEndedNotice auth={rallar.auth} roomNoun="arena" />
            <ArenaPeers arena={arena} />
            {diagnosticsOpen && (
                <DiagnosticsDrawer
                    clock={clock}
                    arena={arena}
                    onClose={() => setDiagnosticsOpen(false)}
                />
            )}
            <ArenaMatchOutcome
                outcome={outcome}
                arena={arena}
                pageReload={pageReload}
                onReturn={() => {
                    if (outcome) {
                        writeReturnedFrom(outcome.id);
                    }
                    setOperationsOpen(true);
                    requestAnimationFrame(() => document.querySelector('[aria-label="Tournaments"]')?.scrollIntoView());
                }}
            />
        </main>
    );
}

/** The panels' own reads connect when the page is shown again, so a disconnection closes them. */
function ArenaSidePanel({ arena, presentation, reconnecting }: ArenaPresentationProps) {
    const disconnection = resolveArenaDisconnection(arena.connectionState);
    return disconnection
        ? (
            <TabDisconnectionNotice
                takenOver={disconnection === 'replaced'}
                gameName="AR Eye Hunter"
                roomNoun="arena"
                error={arena.error}
                onReconnect={arena.reconnect}
            />
        )
        : (
            <ArenaOperations
                arena={arena}
                reconnecting={reconnecting}
                localColor={presentation.localColor}
                matchRemainingMs={presentation.matchRemainingMs}
            />
        );
}

/** The reason stands below the sign-in form in Ops, which may be closed or left at another place. */
function useSignedOutReasonInView(
    reason: string | undefined,
    operationsOpen: boolean,
    setOperationsOpen: (open: boolean) => void
): void {
    useEffect(() => {
        if (reason) {
            setOperationsOpen(true);
        }
    }, [reason, setOperationsOpen]);
    useEffect(() => {
        if (reason && operationsOpen) {
            document.querySelector('.hud--side > .error-panel')?.scrollIntoView({ block: 'nearest' });
        }
    }, [reason, operationsOpen]);
}

// Guest booking needs IndexedDB turns before it can send. Let Ops review a session link
// before starting WebGL. Once started, the arena stays mounted across drawer changes.
function useArenaSceneEnabled(guestOperationsOpen: boolean): boolean {
    const [enabled, setEnabled] = useState(!guestOperationsOpen);
    useEffect(() => {
        if (enabled) {
            return;
        }
        if (!guestOperationsOpen) {
            setEnabled(true);
            return;
        }
        return arenaRoomEntry.onChange(({ destination }) => {
            if (destination?.intent !== 'preview-session') {
                setEnabled(true);
            }
        });
    }, [enabled, guestOperationsOpen]);
    return enabled;
}
