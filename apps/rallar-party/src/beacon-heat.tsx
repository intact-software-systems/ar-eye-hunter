import { useEffect, useState } from 'react';

import type { TemporaryGamePlay } from '@shared-react/temporary-game/temporary-game.tsx';

import { beaconHeatCount, beaconPackVersion } from '../beacon-course.ts';
import type { BeaconRound, BeaconView } from '../beacon-protocol.ts';
import type { BeaconLanguage } from './beacon-catalogue.ts';
import { BeaconInput } from './beacon-input.tsx';
import { beaconText } from './beacon-language.ts';
import { enqueueBeaconWord, nextBeaconBatch, reconcileBeaconQueue, type BeaconQueue } from './beacon-queue.ts';
import { useRoundTimer } from './use-round-timer.ts';

interface HeatProps extends TemporaryGamePlay<BeaconView> {
    readonly language: BeaconLanguage;
    readonly round: BeaconRound;
}

export function BeaconHeat(props: HeatProps) {
    const { view, language, round } = props;
    const { confirmed, words, position, closed, final } = round;
    const { course, spectator } = view;
    const text = beaconText[language];
    const timer = useRoundTimer(round, closed);
    const running = !closed && typeof timer === 'number';
    const available = running && words.length > 0;
    const { count, waitingForWords, onWord } = useHeatDelivery(props, running);
    const next = confirmed + count;
    const header = (
        <header>
            <h2 aria-live="polite">{final ? text.final : text.heat + ' ' + position + ' / ' + beaconHeatCount}</h2>
            {!closed && <b>{toTimerLabel(timer, language)}</b>}
        </header>
    );
    if (closed) {
        return (
            <>
                {header}
                <HeatResult round={round} language={language} count={count} />
            </>
        );
    }
    if (spectator) {
        return (
            <>
                {header}
                <HeatProgress round={round} language={language} />
            </>
        );
    }
    return (
        <>
            {header}
            <BeaconInput
                language={language}
                course={course}
                word={available ? words[next % words.length] : null}
                preview={available ? words[(next + 1) % words.length] : null}
                disabled={timer === 'Time up' || count === 8}
                onWord={onWord}
            />
            {waitingForWords && <p>{text.sync}</p>}
            <BeaconWindows confirmed={confirmed} />
            <p data-testid="beacon-progress">
                {text.confirmed} · {confirmed.toLocaleString(language)} · {text.pending} ·{' '}
                {count.toLocaleString(language)}
            </p>
            {count === 8 && <p role="status">{text.full}</p>}
        </>
    );
}

function useHeatDelivery({ view, round, pending, send, refresh }: HeatProps, running: boolean) {
    const { confirmed, words, position, matchId } = round;
    const { course, spectator } = view;
    const [local, setLocal] = useState<BeaconQueue>({ index: confirmed, words: [] });
    const queue = reconcileBeaconQueue(local, confirmed);
    const count = queue.words.length;
    const waitingForWords = running && !spectator && !words.length;

    useEffect(() => {
        if (waitingForWords) {
            void refresh();
        }
    }, [waitingForWords, refresh]);

    useEffect(() => {
        if (running && !pending && count) {
            send({ kind: 'words', course, pack: beaconPackVersion, matchId, position, ...nextBeaconBatch(queue) });
        }
    }, [running, pending, count, course, matchId, position, queue, send]);

    function onWord(word: string) {
        setLocal((current) => enqueueBeaconWord(reconcileBeaconQueue(current, confirmed), word));
    }

    return { count, waitingForWords, onWord };
}

function HeatProgress({ round, language }: Pick<HeatProps, 'round' | 'language'>) {
    return (
        <ul>
            {round.progress.map((player) => (
                <li key={player.alias}>
                    {player.alias} · {beaconText[language].completed} · {player.count.toLocaleString(language)}
                </li>
            ))}
        </ul>
    );
}

function toTimerLabel(timer: ReturnType<typeof useRoundTimer>, language: BeaconLanguage) {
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

interface HeatResultProps {
    readonly language: BeaconLanguage;
    readonly round: BeaconRound;
    readonly count: number;
}
function HeatResult({ round, language, count }: HeatResultProps) {
    const text = beaconText[language];
    const { final, standings } = round;
    return (
        <>
            <img className="beacon-coast" src="/beacon-dash.svg" alt="" />
            {count > 0 && <p>{text.lost} · {count}</p>}
            {final && (
                <h2>
                    {text.win} · {standings.filter((row) => row.rank === 1).map((row) => row.alias).join(' · ')}
                </h2>
            )}
            <ol>
                {standings.map((row) => (
                    <li key={row.alias}>
                        <b>{row.rank}</b>
                        {row.alias} <span>+{row.heatPoints}</span>
                        <strong>{text.points} · {row.points.toLocaleString(language)}</strong>
                    </li>
                ))}
            </ol>
        </>
    );
}

function BeaconWindows({ confirmed }: { readonly confirmed: number; }) {
    return (
        <div
            className="beacon-windows"
            aria-hidden="true"
            key={Math.floor(confirmed / 3)}
            data-beam={confirmed >= 3}
        >
            {[1, 2, 3].map((id) => <i key={id} data-lit={confirmed > 0 && id <= (confirmed - 1) % 3 + 1} />)}
        </div>
    );
}
