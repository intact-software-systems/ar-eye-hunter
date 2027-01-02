import type { StartedRoomMatch } from '@shared-web/browser/rooms/move-list/match/room-match-state.ts';

import type { BeaconLanguage } from './beacon-catalogue.ts';
import { BeaconInput } from './beacon-input.tsx';
import { beaconText } from './beacon-language.ts';
import type { BeaconRoomProps } from './beacon-race.tsx';
import { computeDueBeaconMove } from './compute-due-beacon-move.ts';
import { useOwnWordCount } from './own-word-count.ts';
import type { BeaconRaceReplay } from './replay-beacon-race.ts';
import { useBeaconProgress } from './use-beacon-progress.ts';
import { useDueMove } from './use-due-move.ts';
import { useRoundTimer } from './use-round-timer.ts';
import { compareServerTime } from './use-server-time-passed.ts';

interface BeaconHeatProps {
    readonly room: BeaconRoomProps;
    readonly list: StartedRoomMatch;
    readonly race: BeaconRaceReplay;
}

/** One heat on this page: the words for a racer, the others' progress, and after the cutoff the scores. */
export function BeaconHeat({ room, list, race }: BeaconHeatProps) {
    const { view: { seat }, roomRef, language } = room;
    const { heat, players } = race;
    const { closed, closes } = heat;
    const text = beaconText[language];
    const timer = useRoundTimer(heat, closed);
    const isRunning = !closed && typeof timer === 'number';
    const { count, addWord } = useOwnWordCount({ groupId: roomRef.groupId, listId: list.listId, heat: heat.heat });
    const progress = useBeaconProgress({
        roomRef,
        list,
        heat: heat.heat,
        ownCount: isRunning && seat !== null ? count : null
    });
    useDueMove(room, seat === null ? null : computeDueBeaconMove(race, seat, count));
    const own = players.find((player) => player.seat === seat);
    const others = players.filter((player) => player !== own);
    return (
        <>
            <header>
                <span>{own && text.you + ' · ' + own.alias}</span>
                {!closed && <b>{toTimerLabel(timer, language)}</b>}
            </header>
            {closed || timer === 'Time up'
                ? <HeatScores race={race} language={language} />
                : (
                    <>
                        {own && (
                            <OwnWindows
                                room={room}
                                race={race}
                                count={count}
                                isRunning={isRunning}
                                // The timer shows the end a little later than the server's clock reaches it.
                                onWord={() => compareServerTime(closes) === 'before' && addWord()}
                            />
                        )}
                        <ul aria-label={text.completed}>
                            {others.map((player) => (
                                <li key={player.seat}>
                                    {player.alias} · {text.completed} ·{' '}
                                    {(progress.get(player.seat) ?? 0).toLocaleString(language)}
                                </li>
                            ))}
                        </ul>
                    </>
                )}
        </>
    );
}

interface OwnWindowsProps extends Pick<BeaconHeatProps, 'room' | 'race'> {
    readonly count: number;
    readonly isRunning: boolean;
    onWord(): void;
}

function OwnWindows(
    { room: { course, language }, race: { heat: { words } }, count, isRunning, onWord }: OwnWindowsProps
) {
    return (
        <>
            <BeaconInput
                language={language}
                course={course}
                word={isRunning ? words[count % words.length] : null}
                preview={isRunning ? words[(count + 1) % words.length] : null}
                disabled={false}
                onWord={onWord}
            />
            <BeaconWindows count={count} />
            <p data-testid="beacon-progress">{beaconText[language].completed} · {count.toLocaleString(language)}</p>
        </>
    );
}

function BeaconWindows({ count }: { readonly count: number; }) {
    return (
        <div className="beacon-windows" aria-hidden="true" key={Math.floor(count / 3)} data-beam={count >= 3}>
            {[1, 2, 3].map((id) => <i key={id} data-lit={count > 0 && id <= (count - 1) % 3 + 1} />)}
        </div>
    );
}

interface HeatScoresProps {
    readonly race: BeaconRaceReplay;
    readonly language: BeaconLanguage;
}

/** The points of the heat and the race so far. A rank waits until the heat is closed. */
function HeatScores({ race: { heat, players, standings }, language }: HeatScoresProps) {
    const text = beaconText[language];
    const missing = players.filter(({ seat }) => heat.missingSeats.includes(seat));
    return (
        <>
            {heat.closed && <img className="beacon-coast" src="/beacon-dash.svg" alt="" />}
            {missing.length > 0 && <p>{text.missing} · {missing.map(({ alias }) => alias).join(' · ')}</p>}
            <ol>
                {standings.map((place) => (
                    <li key={place.seat}>
                        <b>{heat.closed && place.rank}</b>
                        {place.alias}{' '}
                        <span>
                            {heat.missingSeats.includes(place.seat)
                                ? text.noScore
                                : '+' + heat.standings.find(({ seat }) => seat === place.seat)!.points}
                        </span>
                        <strong>{text.points} · {place.points.toLocaleString(language)}</strong>
                    </li>
                ))}
            </ol>
        </>
    );
}

function toTimerLabel(timer: ReturnType<typeof useRoundTimer>, language: BeaconLanguage): string {
    const text = beaconText[language];
    if (typeof timer === 'number') {
        return timer.toLocaleString(language);
    }
    if (timer === 'Time up') {
        return text.closing;
    }
    if (timer === 'Connecting' || timer === 'Checking time') {
        return text.sync;
    }
    return text.prepare + ' · ' + timer;
}
