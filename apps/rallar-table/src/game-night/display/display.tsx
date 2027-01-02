import { useEffect, useState } from 'react';

import { nightGames } from '../../../public-description.ts';
import { toGameNightLink } from '../../read-invitation.ts';
import { GameBoard } from '../../tournament/game-board.tsx';
import type { StationView } from '../../tournament/station-view.ts';
import { Television } from '../../tournament/television.tsx';
import { RoundBoard } from '../round-table.tsx';
import { activityNames, timeExpired } from '../round.ts';
import { ScoreTables } from '../standings/scoreboard.tsx';
import { turnLabel } from '../turn-label.ts';
import {
    idleTableLabel,
    type DisplayView,
    type LiveDisplay
} from './display-view.ts';
import { ExitStation } from './exit-station.tsx';
import { leaveDisplay, useDisplay } from './use-display.ts';
import '../lobby.css';
import './display.css';

export function Display({ station }: { readonly station: boolean; }) {
    const { view, offline, busy, submit, storageKey, key } = useDisplay(station);
    const [fullscreen, setFullscreen] = useState(false);
    const [error, report] = useState(false);
    useEffect(() => {
        const changed = () => setFullscreen(!!document.fullscreenElement);
        document.addEventListener('fullscreenchange', changed);
        return () => document.removeEventListener('fullscreenchange', changed);
    }, []);
    async function toggleFullscreen() {
        report(false);
        try {
            if (document.fullscreenElement) {
                await document.exitFullscreen();
            }
            else {
                await document.documentElement.requestFullscreen();
            }
        }
        catch {
            report(true);
        }
    }
    return (
        <main className="night wall-display">
            <div className="night-actions">
                <b>Rallar Table · Game Night</b>
                {document.fullscreenEnabled && (
                    <button onClick={toggleFullscreen}>{fullscreen ? 'Exit fullscreen' : 'Fullscreen'}</button>
                )}
                {station && view?.status !== 'revoked'
                    ? <ExitStation stationKey={key} storageKey={storageKey} />
                    : (
                        <button onClick={() => leaveDisplay(storageKey, '/')}>
                            Exit {station ? 'station' : 'display'}
                        </button>
                    )}
            </div>
            {error && <p role="alert">Use your browser controls to change fullscreen mode.</p>}
            {offline
                ? <h1 role="status">Connection lost · reconnecting</h1>
                : view?.status === 'live' && 'station' in view && view.assignment
                ? (
                    <fieldset disabled={busy}>
                        {view.error && <p role="alert">{view.error}</p>}
                        <GameBoard assignment={view.assignment} labels={view.labels} submit={submit} />
                    </fieldset>
                )
                : <DisplayContent view={view} station={station} storageKey={storageKey} />}
        </main>
    );
}

interface DisplayProps {
    readonly view: DisplayView | StationView | undefined;
    readonly station: boolean;
    readonly storageKey: string;
}

function DisplayContent({ view, station, storageKey }: DisplayProps) {
    if (!view) {
        return <p role="status">Connecting…</p>;
    }
    if (view.status === 'live') {
        if ('station' in view) {
            return (
                <section className="pairing-card">
                    <h1>{view.title}</h1>
                    <h2>Station {view.station}</h2>
                    <p>Waiting for a pairing</p>
                </section>
            );
        }
        if (view.tournament) {
            const { invitation } = view.tournament;
            const link = invitation ? toGameNightLink({ lobby: view.lobby, invitationSecret: invitation }) : null;
            return <Television screen={{ ...view.tournament, invitation: link }} />;
        }
        return <LiveTables view={view} />;
    }
    return (
        <div className="pairing-card">
            {view.status === 'pending'
                ? (
                    <>
                        <h1>Connect this {station ? 'station' : 'TV'}</h1>
                        <p>
                            In{' '}
                            {station ? 'Tournament Night, choose Pair station' : 'the Game Night lobby, choose Pair TV'}
                            {' '}
                            and enter this code.
                        </p>
                        <section aria-label={station ? 'Station code' : 'Display code'}>{view.code}</section>
                        <p>Only the organiser can connect this screen. The code expires in 45 seconds.</p>
                    </>
                )
                : (
                    <>
                        <h1>{station ? 'Station' : 'Display'} disconnected</h1>
                        <p>The code expired or this screen no longer has access.</p>
                        <button onClick={() => leaveDisplay(storageKey, station ? '/?station' : '/?display')}>
                            Get a new code
                        </button>
                    </>
                )}
        </div>
    );
}

function LiveTables({ view }: { readonly view: LiveDisplay; }) {
    return (
        <section className="television" aria-label="TV view">
            <h1>{view.tables[0]?.activity ? 'Game Night' : nightGames[view.game]}</h1>
            <div className="television-tables">
                {view.tables.map(({ computer, view: round, activity }, index) => (
                    <section key={index} aria-label={'Table ' + (index + 1)}>
                        <h2>
                            Table {index + 1}
                            {activity && ' · ' + activityNames[activity]}
                            {computer && ' · Computer'}
                        </h2>
                        <div className="night-round" data-game={activity ?? view.game}>
                            <strong>
                                {round ? turnLabel(round) : idleTableLabel(activity)}
                            </strong>
                            {round?.match?.result?.reason === timeExpired && <p>{timeExpired}</p>}
                            {round?.turnDeadline !== undefined && (
                                <span className="turn-clock">
                                    {Math.max(0, Math.ceil((round.turnDeadline - view.now) / 1000))}s to move
                                </span>
                            )}
                            {round?.match && (
                                <div className="play">
                                    <RoundBoard
                                        key={round.match.id}
                                        view={round}
                                        ended={!!round.match.result || round.interrupted}
                                    />
                                </div>
                            )}
                        </div>
                    </section>
                ))}
            </div>
            <h2>Evening standings</h2>
            <ScoreTables scores={view.scores} />
        </section>
    );
}
