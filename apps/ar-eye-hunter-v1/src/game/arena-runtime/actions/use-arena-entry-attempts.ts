import {
    useCallback,
    useEffect,
    useRef,
    type Dispatch,
    type RefObject,
    type SetStateAction
} from 'react';

import { arenaRoomEntry } from '../arena-room-entry.ts';

interface ArenaEntryAttemptsInput {
    readonly roomId: string | undefined;
    readonly roomIdRef: RefObject<string | undefined>;
    readonly setError: Dispatch<SetStateAction<string | undefined>>;
}

interface ArenaEntryAttempt {
    /** The arena the player was in when they pressed. */
    readonly roomId: string | undefined;
    readonly refusal: string | undefined;
}

/** Shows why an attempt did not let the player into an arena. */
export type RefuseArenaEntry = (sentence: string) => void;

/**
 * Starts the player's next attempt to enter an arena, which takes back what the page said before. A refusal is shown
 * only of the latest attempt, and only until the player is in another arena, by whatever way.
 */
export function useArenaEntryAttempts(
    { roomId, roomIdRef, setError }: ArenaEntryAttemptsInput
): () => RefuseArenaEntry {
    const latest = useRef<ArenaEntryAttempt | undefined>(undefined);
    const startEntryAttempt = useCallback(() => {
        const attempt = { roomId: roomIdRef.current, refusal: undefined };
        latest.current = attempt;
        setError(undefined);
        return (refusal: string) => {
            if (latest.current === attempt && !isInAnotherArena(attempt, roomIdRef.current)) {
                latest.current = { ...attempt, refusal };
                setError(refusal);
            }
        };
    }, [roomIdRef, setError]);
    useEffect(() => {
        const attempt = latest.current;
        if (attempt?.refusal && isInAnotherArena(attempt, roomId)) {
            latest.current = undefined;
            setError((error) => error === attempt.refusal ? undefined : error);
        }
    }, [roomId, setError]);
    // The room link, the reference form, Watch and the panels enter here and show their own message.
    useEffect(() =>
        arenaRoomEntry.onChange((entry) => {
            if (entry.status === 'joining') {
                startEntryAttempt();
            }
        }), [startEntryAttempt]);
    return startEntryAttempt;
}

/** The page can be between arenas for a moment, which is not another arena. */
function isInAnotherArena(attempt: ArenaEntryAttempt, roomId: string | undefined): boolean {
    return roomId !== undefined && roomId !== attempt.roomId;
}
