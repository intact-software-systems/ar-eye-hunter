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

interface ArenaEntrySentence {
    readonly sentence: string;
    /** The arena the player was in when it was said. */
    readonly roomId: string | undefined;
}

/** Says what came of an attempt to enter an arena. */
export type SayArenaEntrySentence = (sentence: string) => void;

/**
 * Starts the player's next attempt to enter an arena, which takes back what the page said before. Only the latest
 * attempt speaks, and what it said goes once the player is in another arena, by whatever way.
 */
export function useArenaEntryAttempts(
    { roomId, roomIdRef, setError }: ArenaEntryAttemptsInput
): () => SayArenaEntrySentence {
    const latest = useRef<SayArenaEntrySentence | undefined>(undefined);
    const said = useRef<ArenaEntrySentence | undefined>(undefined);
    const startEntryAttempt = useCallback(() => {
        const say = (sentence: string) => {
            if (latest.current === say) {
                said.current = { sentence, roomId: roomIdRef.current };
                setError(sentence);
            }
        };
        latest.current = say;
        said.current = undefined;
        setError(undefined);
        return say;
    }, [roomIdRef, setError]);
    useEffect(() => {
        const last = said.current;
        // The page can be between arenas for a moment, which is not another arena.
        if (last && roomId !== undefined && roomId !== last.roomId) {
            said.current = undefined;
            setError((error) => error === last.sentence ? undefined : error);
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
