import { useEffect, useState } from 'react';

import { Try } from '@shared/resilience/Either.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import { exchangeTableMessage } from '../../party/request-table.ts';
import { RoundBoard, turnLabel } from '../round-table.tsx';
import { nightGames } from '../round.ts';
import { ScoreTables } from '../standings/scoreboard.tsx';
import type { DisplayView, LiveDisplay } from './display-view.ts';
import '../lobby.css';
import './display.css';

const storageKey = 'rallar.table.display';

function displayKey() {
    const existing = Try.compute(() => sessionStorage.getItem(storageKey)).right;
    if (existing) {
        return existing;
    }
    const key = crypto.randomUUID();
    Try.compute(() => sessionStorage.setItem(storageKey, key));
    return key;
}

function useDisplay() {
    const [view, update] = useState<DisplayView>();
    const [offline, setOffline] = useState(false);
    useEffect(() => {
        const lifetime = new AbortController();
        const key = displayKey();
        const stop = startRepeating({
            firstRun: 'now',
            intervalMs: 1000,
            timers: createDefaultTimers(),
            async run() {
                try {
                    const next = await exchangeTableMessage<DisplayView>(
                        '/table-display',
                        { kind: 'display', key },
                        lifetime.signal
                    );
                    if (!lifetime.signal.aborted) {
                        update(next);
                        setOffline(false);
                        if (next.status === 'revoked') {
                            stop();
                        }
                    }
                }
                catch {
                    if (!lifetime.signal.aborted) {
                        setOffline(true);
                    }
                }
            }
        });
        return () => {
            lifetime.abort();
            stop();
        };
    }, []);
    return { view, offline };
}

function leaveDisplay(path: string) {
    Try.compute(() => sessionStorage.removeItem(storageKey));
    location.replace(path);
}

export function Display() {
    const { view, offline } = useDisplay();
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
                <button onClick={() => leaveDisplay('/')}>Exit display</button>
            </div>
            {error && <p role="alert">Use your browser controls to change fullscreen mode.</p>}
            {offline ? <h1 role="status">Connection lost · reconnecting</h1> : <DisplayContent view={view} />}
        </main>
    );
}

function DisplayContent({ view }: { readonly view: DisplayView | undefined; }) {
    if (!view) {
        return <p role="status">Connecting…</p>;
    }
    if (view.status === 'live') {
        return <LiveTables view={view} />;
    }
    return (
        <div className="pairing-card">
            {view.status === 'pending'
                ? (
                    <>
                        <h1>Connect this TV</h1>
                        <p>In the Game Night lobby, choose Pair TV and enter this code.</p>
                        <section aria-label="Display code">{view.code}</section>
                        <p>Only the organiser can connect this screen. The code expires in 45 seconds.</p>
                    </>
                )
                : (
                    <>
                        <h1>Display disconnected</h1>
                        <p>The code expired or this screen no longer has access.</p>
                        <button onClick={() => leaveDisplay('/?display')}>Get a new code</button>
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
