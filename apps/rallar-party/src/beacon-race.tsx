import type { TemporaryGamePlay } from '@shared-react/temporary-game/temporary-game.tsx';

import { beaconHeatCount, beaconPackVersion, courseNames } from '../beacon-course.ts';
import { isPublicBeaconView, type BeaconRound, type BeaconView } from '../beacon-protocol.ts';
import type { BeaconLanguage } from './beacon-catalogue.ts';
import { BeaconHeat } from './beacon-heat.tsx';
import { BeaconWarmup } from './beacon-input.tsx';
import { beaconText } from './beacon-language.ts';

interface RaceProps extends TemporaryGamePlay<BeaconView> {
    readonly language: BeaconLanguage;
}

export function BeaconGame(play: RaceProps) {
    const { language, view } = play;
    const { course, round, spectator, waiting, alias } = view;
    const text = beaconText[language];
    return (
        <main>
            <header>
                <strong>Beacon Dash</strong>
                <span>{courseNames[course]}</span>
            </header>
            <div role="status" aria-atomic="true">
                {round && <RaceStatus round={round} language={language} />}
            </div>
            {!round && (spectator ? <p>{text.watching}</p> : alias && <small>{text.you} · {alias}</small>)}
            {round
                ? <BeaconHeat key={round.matchId + ':' + round.position} {...play} round={round} />
                : waiting
                ? <p>{view.court ? text.late : text.wait}</p>
                : (
                    <>
                        <p>{view.court ? text.court : text.private}</p>
                        <p>{text.rules}</p>
                        <ul>
                            {view.roster.map((player) => (
                                <li key={player.alias}>
                                    {player.alias} {player.ready && <span>✓ {text.ready}</span>}
                                </li>
                            ))}
                        </ul>
                        {!spectator && <BeaconWarmup course={course} language={language} />}
                    </>
                )}
            {!spectator && <RaceControls {...play} />}
        </main>
    );
}

interface RaceStatusProps {
    readonly round: BeaconRound;
    readonly language: BeaconLanguage;
}

function RaceStatus({ round, language }: RaceStatusProps) {
    const text = beaconText[language];
    const { final, position, closed, standings } = round;
    const leaders = standings.filter((row) => row.rank === 1);
    return (
        <>
            <h2>{final ? text.final : text.heat + ' ' + position + ' / ' + beaconHeatCount}</h2>
            {closed && leaders.length > 0 && (
                <strong>
                    {final ? text.win : text.leaders} · {leaders.map((row) => row.alias).join(' · ')}
                    {' · '}
                    {text.points} · {leaders[0].points.toLocaleString(language)}
                </strong>
            )}
        </>
    );
}

function RaceControls({ view, language, pending, send }: RaceProps) {
    const { round, court, host, ready, course, invitation } = view;
    const text = beaconText[language];
    const occurrence = round ?? invitation;
    const action = {
        course,
        pack: beaconPackVersion,
        matchId: occurrence?.matchId ?? null,
        position: occurrence?.position ?? 0
    };
    if (round && !round.final) {
        if (!round.closed) {
            return null;
        }
        return host || court
            ? (
                <button className="confirm" disabled={pending} onClick={() => send({ ...action, kind: 'advance' })}>
                    {text.next}
                </button>
            )
            : <p>{text.waiting}</p>;
    }
    if (court && round || view.waiting && !invitation) {
        return null;
    }
    if (!ready) {
        return (
            <button className="confirm" disabled={pending} onClick={() => send({ ...action, kind: 'ready' })}>
                {occurrence ? text.again : text.ready}
            </button>
        );
    }
    return host || court
        ? (
            <button
                className="confirm"
                disabled={pending || !view.canStart}
                onClick={() => send({ ...action, kind: 'start' })}
            >
                {occurrence ? text.rematch : text.start}
            </button>
        )
        : <p>{text.waiting}</p>;
}

export function BeaconPublic({ view, language }: { readonly view: object; readonly language: BeaconLanguage; }) {
    const text = beaconText[language];
    if (!isPublicBeaconView(view)) {
        return <p role="alert">{text.invalid}</p>;
    }
    return (
        <main className="screen">
            <h1>Beacon Dash · {courseNames[view.course]}</h1>
            <p>{text.heat} {view.position} / {beaconHeatCount}</p>
            <h2 lang={view.course.split('-')[0]}>{view.target}</h2>
            <p>{text.completed} · {view.completed.toLocaleString(language)}</p>
        </main>
    );
}
