import {
    lazy,
    Suspense,
    useMemo,
    type ComponentType
} from 'react';

import {
    readSavedRoom,
    SeatedGame,
    useTemporaryGameNavigation
} from '@shared-react/temporary-game/temporary-game.tsx';
import { useRoomMatch } from '@shared-react/temporary-game/use-room-match.ts';
import {
    readTemporaryGameCourt,
    type TemporaryGameEntry,
    type TemporaryGameSeat
} from '@shared-web/game/temporary-game-seat.ts';

import { replayedGames, toTableCourtPath, toTableRulesId } from '../../../public-description.ts';
import { scope } from '../../table-participants.ts';
import { replayCourts } from './replay-courts.ts';

interface AssignedCourtProps {
    readonly seat: TemporaryGameSeat;
}

/** The page of one seat in the standalone Game Night, which assigns it and collects the result. */
export function TableCourt() {
    const { entry } = useTemporaryGameNavigation(readEntry);
    const game = replayedGames.find(({ id }) => toTableCourtPath(id) === location.pathname);
    const AssignedCourt = useMemo(() => game && createAssignedCourt(game), [game]);
    return (
        <main className="page">
            {entry && game && AssignedCourt
                ? (
                    <SeatedGame entry={entry} scope={scope}>
                        {(seat) =>
                            seat.court?.activity === game.id
                                ? (
                                    <Suspense fallback={<p role="status">Opening {game.name}…</p>}>
                                        <AssignedCourt seat={seat} />
                                    </Suspense>
                                )
                                : <p role="alert">This seat belongs to a different game.</p>}
                    </SeatedGame>
                )
                : (
                    <>
                        <p role="alert">Open {game?.name ?? 'Table'} from your Game Night seat.</p>
                        <a href="/">Back to Table</a>
                    </>
                )}
        </main>
    );
}

function readEntry(): TemporaryGameEntry | undefined {
    const launch = readTemporaryGameCourt();
    return launch === null ? undefined : launch ?? readSavedRoom(scope);
}

function createAssignedCourt({ id, name }: typeof replayedGames[number]): ComponentType<AssignedCourtProps> {
    return lazy(async () => {
        const { computeRanks, CourtTable } = await replayCourts[id]();
        const rules = { rulesId: toTableRulesId(id), computeRanks };
        return {
            default: function AssignedCourt ({ seat }: AssignedCourtProps) {
                const match = useRoomMatch(seat, rules);
                return match ? <CourtTable {...match} name={name} /> : <p role="status">Checking your seat…</p>;
            }
        };
    });
}
