import { useCallback, useRef, useState } from 'react';

import type { ArenaMatchStartRefusalReason } from '@ar-eye-hunter/arena-match.ts';

/** Why the match the host asked for did not start; a refused session start brings its own text. */
export type ArenaMatchStartRefusal =
    | Readonly<{ reason: 'session-refused'; message: string; }>
    | Readonly<{
        reason:
            | ArenaMatchStartRefusalReason
            | 'interrupted'
            | 'not-in-time'
            | 'server-refused'
            | 'server-unconfirmed';
    }>;

export type ArenaMatchStart =
    | Readonly<{ status: 'idle'; }>
    | Readonly<{ status: 'starting'; }>
    | Readonly<{ status: 'refused'; refusal: ArenaMatchStartRefusal; }>;

export interface ArenaMatchStartState {
    readonly matchStart: ArenaMatchStart;
    /** False while another start waits, so two quick clicks start one match. */
    readonly beginMatchStart: (matchId: string) => boolean;
    readonly completeMatchStart: (matchId: string) => void;
    readonly refuseMatchStart: (matchId: string, refusal: ArenaMatchStartRefusal) => void;
    readonly clearMatchStart: () => void;
}

/** The one owner of the host's match start, from the click until the match runs or the start is refused (D1234). */
export function useArenaMatchStartState(): ArenaMatchStartState {
    const [matchStart, setMatchStart] = useState<ArenaMatchStart>({ status: 'idle' });
    const startingMatchIdRef = useRef<string | undefined>(undefined);
    const beginMatchStart = useCallback((matchId: string) => {
        if (startingMatchIdRef.current !== undefined) {
            return false;
        }
        startingMatchIdRef.current = matchId;
        setMatchStart({ status: 'starting' });
        return true;
    }, []);
    // A start settles once: what a settled or cleared start still reports says nothing about the next one.
    const settleMatchStart = useCallback((matchId: string, next: ArenaMatchStart) => {
        if (startingMatchIdRef.current === matchId) {
            startingMatchIdRef.current = undefined;
            setMatchStart(next);
        }
    }, []);
    const completeMatchStart = useCallback(
        (matchId: string) => settleMatchStart(matchId, { status: 'idle' }),
        [settleMatchStart]
    );
    const refuseMatchStart = useCallback(
        (matchId: string, refusal: ArenaMatchStartRefusal) => settleMatchStart(matchId, { status: 'refused', refusal }),
        [settleMatchStart]
    );
    const clearMatchStart = useCallback(() => {
        startingMatchIdRef.current = undefined;
        setMatchStart({ status: 'idle' });
    }, []);
    return { matchStart, beginMatchStart, completeMatchStart, refuseMatchStart, clearMatchStart };
}
