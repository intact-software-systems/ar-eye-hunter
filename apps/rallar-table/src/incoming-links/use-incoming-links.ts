import { useEffectEvent, useLayoutEffect } from 'react';

import { gameNightNavigation } from '../game-night/game-night-navigation.ts';
import type { TableSelection } from '../local/use-local-path.tsx';
import { invitationScreen } from './invitation-screen.ts';

interface IncomingLinks {
    /** Whether this site offers Game Night. */
    readonly enabled: boolean;
    /** Undefined in the library. */
    readonly current: TableSelection | undefined;
    setCurrent(selection: TableSelection): void;
    openNight(): void;
}

/** Follows a link that the open page gets in its address. A screen in use keeps its place. */
export function useIncomingLinks({ enabled, current, setCurrent, openNight }: IncomingLinks): void {
    const follow = useEffectEvent(() => {
        if (enabled && !current && gameNightNavigation.takeCourtReturn()) {
            openNight();
            return;
        }
        if (!enabled) {
            // The alerts listener is inactive, but still scrub incoming fragments.
            gameNightNavigation.takeAlert();
        }
        const invitation = gameNightNavigation.takeInvitation();
        const next = invitation && invitationScreen(invitation);
        if (next && (!current || (current.mode === 'gathering' && next.mode === 'pair'))) {
            setCurrent(next);
        }
    });
    useLayoutEffect(() => {
        const listener = () => follow();
        window.addEventListener('hashchange', listener);
        return () => window.removeEventListener('hashchange', listener);
    }, []);
}
