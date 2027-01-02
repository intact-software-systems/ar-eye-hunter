import { useMemo } from 'react';

import { RoomMatchNotices, type RoomMatchWords } from '@shared-react/temporary-game/room-match-notices.tsx';
import type { RoomMatch } from '@shared-react/temporary-game/use-room-match.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import type { StartedRoomMatch } from '@shared-web/browser/rooms/move-list/match/room-match-state.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { beaconHeatCount } from '../beacon-course.ts';
import { courseNames, type BeaconCourse } from '../public-description.ts';
import type { BeaconLanguage } from './beacon-catalogue.ts';
import { BeaconHeat } from './beacon-heat.tsx';
import { beaconText } from './beacon-language.ts';
import { BeaconLobby, type BeaconRoomPeople } from './beacon-lobby.tsx';
import { replayBeaconRace, type BeaconRaceReplay } from './replay-beacon-race.ts';
import { canAddBeaconMove } from './use-due-beacon-move.ts';
import { useServerTimePassed } from './use-server-time-passed.ts';

export interface BeaconRoomProps extends RoomMatch {
    readonly roomRef: GroupRef;
    readonly people: BeaconRoomPeople;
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
                ? <p role="alert">{beaconText[language].rulesDiffer}</p>
                : !seatEnd && <BeaconLobby {...room} />}
        </main>
    );
}

/** The page sends its score by itself, so the player hears of a move only when it is late or refused for good. */
function BeaconNotices({ view, reconnect, seatEnd, language }: BeaconRoomProps) {
    const text = beaconText[language];
    const words: RoomMatchWords = {
        away: null,
        endings: {
            reporting: view.seat === null ? text.reportMissing : text.reporting,
            'report-missing': text.reportMissing,
            agreed: text.agreed,
            disputed: text.disputed
        }
    };
    const notable = {
        ...view,
        ownMove: view.ownMove === 'sending' ? null : view.ownMove,
        refusal: view.refusal === 'number-conflict' ? null : view.refusal
    };
    return <RoomMatchNotices view={notable} reconnect={reconnect} seatEnd={seatEnd} words={words} />;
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
    const { view, people, isCourt, language, playAgain } = room;
    const text = beaconText[language];
    return (
        <>
            {view.seat === null && people.ownId && (
                <p>{people.isWatching ? text.watching : isCourt ? text.late : text.wait}</p>
            )}
            <BeaconHeat key={list.listId + ':' + race.heat.heat} room={room} list={list} race={race} />
            {view.canPlayAgain && (
                <button className="confirm" disabled={!view.isConnected} onClick={playAgain}>{text.again}</button>
            )}
            {!race.isOver && <NextHeat room={room} race={race} />}
        </>
    );
}

/** Every seat can go on once the heat has every score, or ten seconds after its end without one. */
function NextHeat({ room: { view, play, language }, race: { heat } }: Pick<BeaconRaceProps, 'room' | 'race'>) {
    const isTimeUp = useServerTimePassed(heat.closes);
    const canEndWithoutScore = useServerTimePassed(heat.endsFrom);
    if (view.seat === null || !isTimeUp || heat.heat === beaconHeatCount) {
        return null;
    }
    return (
        <button
            className="confirm"
            disabled={!canAddBeaconMove(view) || !heat.closed && !canEndWithoutScore}
            onClick={() => play({ kind: 'next', heat: heat.heat })}
        >
            {beaconText[language].next}
        </button>
    );
}
