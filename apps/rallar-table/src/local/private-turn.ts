import {
    createContext,
    useContext,
    useLayoutEffect,
    useState,
    type Dispatch,
    type SetStateAction
} from 'react';
import { flushSync } from 'react-dom';

import { serverGames } from '../../public-description.ts';
import type { Tile } from '../dominoes/dominoes.ts';
import type { Mask } from '../festival-faces/festival-faces.ts';

export interface PrivateDraft {
    readonly cargo?: { readonly draft: string; readonly tiles: readonly number[]; };
    readonly conclusion?: readonly number[];
    readonly patrol?: { readonly formation: number; readonly selected: number | undefined; readonly scout: boolean; };
    readonly routes?: { readonly undo: readonly (readonly string[])[]; readonly selected: readonly string[]; };
    readonly deployment?: { readonly fleet: readonly number[]; readonly ship: number; readonly vertical: boolean; };
    readonly home?: boolean;
    readonly placement?: { readonly mask: Mask; readonly selected: number; };
    readonly tile?: Tile;
}

export const PrivateChoice = createContext<readonly [PrivateDraft, Dispatch<SetStateAction<PrivateDraft>>] | undefined>(
    undefined
);

// LocalBoard keeps the current turn’s draft while the projected board is unmounted.
export function usePrivateDraft() {
    const shared = useContext(PrivateChoice);
    const own = useState<PrivateDraft>({});
    return shared ?? own;
}

export function isPrivateGame(id: string) {
    return id === serverGames.mistPatrol.id || id === serverGames.festivalFaces.id || id === serverGames.waypoints.id ||
        id === serverGames.lanternCase.id || id === serverGames.wordFerries.id || id === serverGames.signalRuns.id ||
        id === serverGames.battleship.id ||
        id === serverGames.dominoes.id;
}

export function showsPublicFinish(id: string) {
    return id === serverGames.festivalFaces.id || id === serverGames.waypoints.id ||
        id === serverGames.lanternCase.id ||
        id === serverGames.wordFerries.id;
}

export function usePrivateCover(privateTurn: boolean, cover: () => void) {
    useLayoutEffect(() => {
        if (!privateTurn) {
            return;
        }
        function hide() {
            // The page can freeze before a scheduled React update commits.
            flushSync(cover);
        }
        function visibility() {
            if (document.hidden) {
                hide();
            }
        }
        window.addEventListener('pagehide', hide);
        document.addEventListener('visibilitychange', visibility);
        return () => {
            window.removeEventListener('pagehide', hide);
            document.removeEventListener('visibilitychange', visibility);
        };
    }, [privateTurn, cover]);
}
