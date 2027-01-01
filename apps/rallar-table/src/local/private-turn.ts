import {
    createContext,
    useContext,
    useLayoutEffect,
    useState,
    type Dispatch,
    type SetStateAction
} from 'react';
import { flushSync } from 'react-dom';

import type { Tile } from '../dominoes/dominoes.ts';
import { festivalFacesMetadata } from '../festival-faces/festival-faces-metadata.ts';
import type { Mask } from '../festival-faces/festival-faces.ts';
import { lanternCaseMetadata } from '../lantern-case/lantern-case-metadata.ts';
import { mistPatrolMetadata } from '../mist-patrol/mist-patrol-metadata.ts';
import { battleshipGame, dominoesGame } from '../party/games.ts';
import { signalRunsMetadata } from '../signal-runs/signal-runs-metadata.ts';
import { waypointsMetadata } from '../waypoints/waypoints-metadata.ts';
import { wordFerriesMetadata } from '../word-ferries/word-ferries-metadata.ts';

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
    return id === mistPatrolMetadata.id || id === festivalFacesMetadata.id || id === waypointsMetadata.id ||
        id === lanternCaseMetadata.id || id === wordFerriesMetadata.id || id === signalRunsMetadata.id ||
        id === battleshipGame.id ||
        id === dominoesGame.id;
}

export function showsPublicFinish(id: string) {
    return id === festivalFacesMetadata.id || id === waypointsMetadata.id || id === lanternCaseMetadata.id ||
        id === wordFerriesMetadata.id;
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
