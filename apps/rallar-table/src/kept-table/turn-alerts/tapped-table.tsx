import { createContext, useContext, useEffect, useEffectEvent, useState } from 'react';

import { gameNightNavigation, type FriendVisit } from '../../game-night/game-night-navigation.ts';
import { takeTurnAlertClick, TURN_ALERT_OPENED } from './turn-alert-click.ts';
import { readTurnAlertVisit } from './turn-alert-rooms.ts';

interface TappedTable {
    /** The table of a tapped notification that is not open yet. */
    readonly visit: FriendVisit | undefined;
    dismiss(): void;
}

export const TappedTableContext = createContext<TappedTable | undefined>(undefined);

/**
 * Follows the taps on turn notifications. The library opens the table at once. Another screen first leaves what it
 * holds: the table opens when the library is back, or on a fresh page.
 */
export function useTappedTable(isLibrary: boolean, open: (visit: FriendVisit) => void): TappedTable {
    const [visit, setVisit] = useState<FriendVisit>();
    useEffect(() => {
        const lifetime = new AbortController();
        watchTaps(setVisit, lifetime.signal);
        return () => lifetime.abort();
    }, []);
    useEffect(() => {
        if (isLibrary && visit) {
            setVisit(undefined);
            open(visit);
        }
    }, [isLibrary, visit, open]);
    return { visit, dismiss: () => setVisit(undefined) };
}

function watchTaps(receive: (visit: FriendVisit) => void, signal: AbortSignal): void {
    async function take() {
        const launched = gameNightNavigation.takeTurnAlert();
        // A page without storage still gets its table from the address.
        const clicked = await takeClick().catch(() => undefined);
        const groupId = launched ?? clicked;
        if (groupId && !signal.aborted) {
            receive(await readTurnAlertVisit(groupId));
        }
    }
    navigator.serviceWorker?.addEventListener('message', ({ data }) => {
        if (data === TURN_ALERT_OPENED) {
            void take();
        }
    }, { signal });
    window.addEventListener('hashchange', take, { signal });
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
            void take();
        }
    }, { signal });
    void take();
}

async function takeClick(): Promise<string | undefined> {
    return await takeTurnAlertClick(caches);
}

/** Leaves the screen for the tapped table once nothing on it is lost. */
export function useTapOpensTable(canLeave: boolean, leave: () => void): void {
    const visit = useContext(TappedTableContext)?.visit;
    const open = useEffectEvent(leave);
    useEffect(() => {
        if (visit && canLeave) {
            open();
        }
    }, [visit, canLeave]);
}

/** As above for a table that the room keeps. Its board can also be the one that the player tapped for. */
export function useTapLeavesTable(groupId: string, leave: () => void): void {
    const tapped = useContext(TappedTableContext);
    const isShown = tapped?.visit?.groupId === groupId;
    const dismiss = useEffectEvent(() => tapped?.dismiss());
    useEffect(() => {
        if (isShown) {
            dismiss();
        }
    }, [isShown]);
    useTapOpensTable(!isShown, leave);
}

/** The player decides, because this screen cannot come back as it is. */
export function TappedTableChoice({ open }: { open(visit: FriendVisit): void; }) {
    const tapped = useContext(TappedTableContext);
    const visit = tapped?.visit;
    return (
        <section className={visit && 'page'} aria-label={visit && 'Your friend has played'}>
            {/* A screen reader announces only what comes into a region that is already there. */}
            <div aria-live="polite">
                {visit && (
                    <p>
                        Your friend has played in Checkers. Opening that game leaves this screen. An unfinished game
                        here ends.
                    </p>
                )}
            </div>
            {visit && (
                <>
                    <button className="primary" onClick={() => open(visit)}>Open Checkers</button>
                    <button onClick={tapped.dismiss}>Not now</button>
                </>
            )}
        </section>
    );
}

interface TapWithoutTableProps {
    readonly canLeave: boolean;
    readonly hasInvitation: boolean;
    leave(): void;
}

/** In a lobby without a table there is only an invitation to lose, so only then the player decides. */
export function TapWithoutTable({ canLeave, hasInvitation, leave }: TapWithoutTableProps) {
    useTapOpensTable(canLeave && !hasInvitation, leave);
    return hasInvitation && <TappedTableChoice open={leave} />;
}
