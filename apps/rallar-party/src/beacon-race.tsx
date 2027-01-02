import { useMemo } from 'react';

import { RoomMatchNotices, type RoomMatchWords } from '@shared-react/temporary-game/room-match-notices.tsx';
import type { RoomMatch } from '@shared-react/temporary-game/use-room-match.ts';
import type { RoomPeople } from '@shared-react/temporary-game/use-room-people.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import type { StartedRoomMatch } from '@shared-web/browser/rooms/move-list/match/room-match-state.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { beaconHeatCount } from '../beacon-course.ts';
import { beaconAliases } from '../beacon-protocol.ts';
import { courseNames, type BeaconCourse } from '../public-description.ts';
import type { BeaconLanguage } from './beacon-catalogue.ts';
import { BeaconHeat } from './beacon-heat.tsx';
import { beaconText } from './beacon-language.ts';
import { BeaconLobby } from './beacon-lobby.tsx';
import { replayBeaconRace, type BeaconRaceReplay } from './replay-beacon-race.ts';
import { toDueMoveNotices } from './use-due-move.ts';
import { useServerTimePassed } from './use-server-time-passed.ts';

export interface BeaconRoomProps extends RoomMatch {
    readonly roomRef: GroupRef;
    /** Undefined while the page does not know its room or the server's time. */
    readonly people: RoomPeople | undefined;
    /** This page's own guest. Undefined once the seat ended. */
    readonly ownId: string | undefined;
    readonly course: BeaconCourse;
    /** A court plays one race. Another room plays again. */
    readonly isCourt: boolean;
    readonly language: BeaconLanguage;
}

/** While the room has a race that this page can show, running or over. */
const raceStatuses: readonly RoomMatchView.Status[] = [
    'playing',
    'reporting',
    'report-missing',
    'agreed',
    'disputed'
];

/** The lobby, the race or its result, with what the page waits for. */
export function BeaconRoom(room: BeaconRoomProps) {
    const { view, seatEnd, course, language } = room;
    const list = raceStatuses.includes(view.status) ? view.list : null;
    const race = useMemo(() => list && replayBeaconRace(course, list, view.moves), [course, list, view.moves]);
    return (
        <main>
            <header>
                <strong>Beacon Dash</strong>
                <span>{courseNames[course]}</span>
            </header>
            <div aria-live="polite" aria-atomic="true">
                {race && <RaceStatus race={race} language={language} />}
            </div>
            <BeaconNotices {...room} />
            {list && race
                ? <BeaconRace room={room} list={list} race={race} />
                : view.status === 'rules-differ'
                ? (
                    <>
                        <p role="alert">{beaconText[language].rulesDiffer}</p>
                        <PlayAgain {...room} />
                    </>
                )
                : !seatEnd && <BeaconLobby {...room} />}
        </main>
    );
}

function BeaconNotices({ view, reconnect, seatEnd, people, isCourt, language }: BeaconRoomProps) {
    const text = beaconText[language];
    const isWaiting = view.status === 'report-missing' || view.status === 'reporting' && view.seat === null;
    const words: RoomMatchWords = {
        away: null,
        endings: {
            // Only a court needs the result of its race. A private race goes on without one.
            ...(isCourt && {
                reporting: isWaiting ? text.reportMissing : text.reporting,
                'report-missing': text.reportMissing,
                agreed: text.agreed
            }),
            disputed: text.disputed
        }
    };
    return (
        <>
            <RoomMatchNotices view={toDueMoveNotices(view)} reconnect={reconnect} seatEnd={seatEnd} words={words} />
            {isCourt && isWaiting && !seatEnd && view.list && people && (
                <AbsentRacers list={view.list} people={people} language={language} />
            )}
        </>
    );
}

interface AbsentRacersProps {
    readonly list: StartedRoomMatch;
    readonly people: RoomPeople;
    readonly language: BeaconLanguage;
}

/** The page does not know whose confirmation is missing, so it names who is away and says what an absent racer can do. */
function AbsentRacers({ list, people, language }: AbsentRacersProps) {
    const text = beaconText[language];
    const absent = list.seats.filter(({ principalId }) => !people.playerIds.includes(principalId));
    return absent.length > 0 && (
        <p role="status">
            {text.absent} · {absent.map(({ seat }) => beaconAliases[seat - 1]).join(' · ')}
            <br />
            {text.confirmAgain}
        </p>
    );
}

interface RaceStatusProps {
    readonly race: BeaconRaceReplay;
    readonly language: BeaconLanguage;
}

function RaceStatus({ race: { heat, standings, isOver }, language }: RaceStatusProps) {
    const text = beaconText[language];
    const leaders = standings.filter((place) => place.rank === 1);
    return (
        <>
            <h2>{isOver ? text.final : text.heat + ' ' + heat.heat + ' / ' + beaconHeatCount}</h2>
            {heat.closed && (
                <strong>
                    {isOver ? text.win : text.leaders} · {leaders.map((place) => place.alias).join(' · ')}
                    {' · '}
                    {text.points} · {leaders[0].points.toLocaleString(language)}
                </strong>
            )}
        </>
    );
}

interface BeaconRaceProps {
    readonly room: BeaconRoomProps;
    readonly list: StartedRoomMatch;
    readonly race: BeaconRaceReplay;
}

function BeaconRace({ room, list, race }: BeaconRaceProps) {
    const { view, people, ownId, isCourt, language } = room;
    const text = beaconText[language];
    return (
        <>
            {view.seat === null && ownId && people && (
                <p>{people.isWatching ? text.watching : isCourt ? text.late : text.wait}</p>
            )}
            <BeaconHeat key={list.listId + ':' + race.heat.heat} room={room} list={list} race={race} />
            <PlayAgain {...room} />
            {!race.isOver && <NextHeat room={room} race={race} />}
        </>
    );
}

function PlayAgain({ view, playAgain, language }: BeaconRoomProps) {
    return view.canPlayAgain && (
        <button className="confirm" disabled={!view.isConnected} onClick={playAgain}>
            {beaconText[language].again}
        </button>
    );
}

/** Every seat can go on once the heat has every score, or ten seconds after its end without one. */
function NextHeat({ room: { view, play, language }, race: { heat } }: Pick<BeaconRaceProps, 'room' | 'race'>) {
    const isTimeUp = useServerTimePassed(heat.closes);
    const canEndWithoutScore = useServerTimePassed(heat.endsFrom);
    const canAddMove = view.status === 'playing' && view.isConnected && view.ownMove === null;
    if (view.seat === null || !isTimeUp || heat.heat === beaconHeatCount) {
        return null;
    }
    return (
        <button
            className="confirm"
            disabled={!canAddMove || !heat.closed && !canEndWithoutScore}
            onClick={() => play({ kind: 'next', heat: heat.heat })}
        >
            {beaconText[language].next}
        </button>
    );
}
