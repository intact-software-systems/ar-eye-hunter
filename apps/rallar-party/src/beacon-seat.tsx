import { useMemo } from 'react';

import { GameInvitations } from '@shared-react/temporary-game/game-invitations.tsx';
import { gameTranslations } from '@shared-react/temporary-game/game-translations.ts';
import { useRoomMatch } from '@shared-react/temporary-game/use-room-match.ts';
import { useRoomSnapshot } from '@shared-react/temporary-game/use-room-snapshot.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RoomMatchRules } from '@shared-web/browser/rooms/move-list/match/room-match-state.ts';
import type { TemporaryGameSeat } from '@shared-web/game/temporary-game-seat.ts';

import { resolveBeaconCourse } from '../beacon-protocol.ts';
import { beaconDescription, beaconRulesId, type BeaconCourse } from '../public-description.ts';
import type { BeaconLanguage } from './beacon-catalogue.ts';
import { beaconText } from './beacon-language.ts';
import { BeaconRoom } from './beacon-race.tsx';
import { computeBeaconRanks } from './replay-beacon-race.ts';

interface BeaconSeatProps {
    readonly seat: TemporaryGameSeat;
    readonly language: BeaconLanguage;
}

/** The race of this page's room, on the course that the room names. */
export function BeaconSeat({ seat, language }: BeaconSeatProps) {
    const room = useRoomSnapshot(seat.roomRef);
    const course = room && resolveBeaconCourse(room.group);
    if (!room) {
        return <p role="status">{gameTranslations[language].checkingSeat}</p>;
    }
    return course
        ? <SeatedRace seat={seat} language={language} course={course} />
        : <p role="alert">{beaconText[language].invalid}</p>;
}

interface SeatedRaceProps extends BeaconSeatProps {
    readonly course: BeaconCourse;
}

function SeatedRace({ seat, language, course }: SeatedRaceProps) {
    const match = useRoomMatch(seat, useMemo(() => toBeaconRules(course), [course]));
    return (
        <>
            {match
                ? (
                    <BeaconRoom
                        {...match}
                        roomRef={seat.roomRef}
                        ownId={rallar.session()?.clientId}
                        course={course}
                        isCourt={!!seat.court}
                        language={language}
                    />
                )
                : <p role="status">{gameTranslations[language].checkingSeat}</p>}
            {match && !match.seatEnd && seat.invitationSecret && <GameInvitations seat={seat} />}
        </>
    );
}

function toBeaconRules(course: BeaconCourse): Omit<RoomMatchRules, 'matchId'> {
    return {
        rulesId: beaconRulesId(course),
        minimumPlayers: beaconDescription.minimumPlayers,
        computeRanks: (moves, list) => computeBeaconRanks(course, list, moves)
    };
}
