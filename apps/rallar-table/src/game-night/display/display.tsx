import { useEffect, useRef, useState } from 'react';

import { Try } from '@shared/resilience/Either.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import { exchangeTableMessage } from '../../party/request-table.ts';
import { toGameNightLink } from '../../read-invitation.ts';
import type { CupCommand } from '../../tournament/cup.ts';
import { GameBoard } from '../../tournament/game-board.tsx';
import type { StationView } from '../../tournament/station-view.ts';
import { Television } from '../../tournament/television.tsx';
import { RoundBoard, turnLabel } from '../round-table.tsx';
import { nightGames } from '../round.ts';
import { ScoreTables } from '../standings/scoreboard.tsx';
import type { DisplayView, LiveDisplay } from './display-view.ts';
import '../lobby.css';
import './display.css';

function displayKey(storageKey: string) {
    const existing = Try.compute(() => sessionStorage.getItem(storageKey)).right;
    if (existing) {
        return existing;
    }
    const key = crypto.randomUUID();
    Try.compute(() => sessionStorage.setItem(storageKey, key));
    return key;
}

function useScreenState(key: string) {
    const [view, update] = useState<DisplayView | StationView>();
    const [offline, setOffline] = useState(false);
    const [busy, setBusy] = useState(false);
    const sequence = useRef(0);
    const sending = useRef(false);
    async function submit(command: CupCommand) {
        if (sending.current) {
            return;
        }
        ++sequence.current;
        sending.current = true;
        setBusy(true);
        try {
            update(await exchangeTableMessage<StationView>('/table-station', { kind: 'station', key, command }));
        }
        catch {
            setOffline(true);
        }
        finally {
            sending.current = false;
            setBusy(false);
        }
    }
    return { view, offline, busy, submit, update, setOffline, sending, sequence };
}

function useDisplay(station: boolean, key: string) {
    const { view, offline, busy, submit, update, setOffline, sending, sequence } = useScreenState(key);
    useEffect(() => {
        const lifetime = new AbortController();
        const stop = startRepeating({
            firstRun: 'now',
            intervalMs: 1000,
            timers: createDefaultTimers(),
            async run() {
                if (sending.current) {
                    return;
                }
                const read = sequence.current;
                try {
                    const next = await exchangeTableMessage<DisplayView | StationView>(
                        station ? '/table-station' : '/table-display',
                        { kind: station ? 'station' : 'display', key },
                        lifetime.signal
                    );
                    if (!lifetime.signal.aborted && sequence.current === read) {
                        update(next);
                        setOffline(false);
                        if (next.status === 'revoked') {
                            stop();
                        }
                    }
                }
                catch {
                    if (!lifetime.signal.aborted && sequence.current === read) {
                        setOffline(true);
                    }
                }
            }
        });
        return () => {
            lifetime.abort();
            stop();
        };
    }, [station, key, sending, sequence, update, setOffline]);
    return { view, offline, busy, submit };
}

function leaveDisplay(storageKey: string, path: string) {
    Try.compute(() => sessionStorage.removeItem(storageKey));
    location.replace(path);
}

function ExitStation({ stationKey, storageKey }: { readonly stationKey: string; readonly storageKey: string; }) {
    const [busy, setBusy] = useState(false);
    const [failed, report] = useState(false);
    async function exit() {
        if (!window.confirm('Disconnect this station? Players will need to replay any unfinished match.')) {
            return;
        }
        setBusy(true);
        try {
            const result = await exchangeTableMessage<{ ok: boolean; }>('/table-station', {
                kind: 'exit',
                key: stationKey
            });
            if (result.ok) {
                leaveDisplay(storageKey, '/');
                return;
            }
        }
        catch {
            // Keep the key until the referee confirms release or the host revokes it.
        }
        report(true);
        setBusy(false);
    }
    return (
        <>
            <button disabled={busy} onClick={exit}>Exit station</button>
            {failed && (
                <>
                    <p role="alert">
                        Could not confirm exit. Retry or ask the host to disconnect this station in Tournament Night.
                        Returning to the library may leave this tablet paired.
                    </p>
                    <button disabled={busy} onClick={() => location.replace('/')}>Return to library</button>
                </>
            )}
        </>
    );
}

export function Display({ station }: { readonly station: boolean; }) {
    const storageKey = station ? 'rallar.table.station' : 'rallar.table.display';
    const [key] = useState(() => displayKey(storageKey));
    const { view, offline, busy, submit } = useDisplay(station, key);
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
            <h1>{nightGames[view.game]}</h1>
            <div className="television-tables">
                {view.tables.map(({ computer, view: round }, index) => (
                    <section key={index} aria-label={'Table ' + (index + 1)}>
                        <h2>Table {index + 1}{computer && ' · Computer'}</h2>
                        <div className="night-round" data-game={view.game}>
                            <strong>{round ? turnLabel(round) : 'Waiting for players'}</strong>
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
