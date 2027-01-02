import { useEffect, useState } from 'react';

import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { nightGames } from '../../public-description.ts';
import { RoundBoard } from '../game-night/round-table.tsx';
import { turnLabel } from '../game-night/turn-label.ts';
import { InvitationQr } from '../table-invitation.tsx';
import {
    equipmentLabel,
    reportLabel,
    type AssignmentView,
    type CupView
} from './cup.ts';
import { screenLabel } from './entrant-label.ts';
import type { TournamentView } from './roster.ts';
import type { TournamentScreen } from './screen.ts';
import { CallStrip, TournamentDraw } from './television-draw.tsx';
import './television.css';

export function Television({ screen }: { readonly screen: TournamentScreen; }) {
    const { view, mode, invitation } = screen;
    const { cup } = view;
    const assignments = useTableBoards(cup, mode);
    const final = cup?.assignments.find((entry) =>
        cup.draw.matches.find((match) => match.slot === entry.slot)?.round === 'Final'
    );
    const featured = assignments.find((entry) => entry.table === mode);
    const games = final ? [final] : mode === 'bracket' ? [] : featured ? [featured] : assignments;
    return (
        <section className="cup-tv" aria-label="TV view">
            <div className="cup-banner">
                <h1>{view.title}</h1>
                {cup && games.length > 0 && cup.draw.champion !== null && (
                    <strong>Champion · {screenLabel(view, cup.draw.champion)}</strong>
                )}
                <b>{!cup ? 'Registration open' : cup.mixedGames ? 'Mixed games' : nightGames[cup.game]}</b>
            </div>
            {!cup ? <CheckIn view={view} invitation={invitation} /> : games.length === 0
                ? <TournamentDraw view={view} cup={cup} />
                : (
                    <>
                        <div className="cup-broadcast" data-single={games.length === 1}>
                            {games.map((game) => <Broadcast key={game.slot} view={view} game={game} final={!!final} />)}
                        </div>
                        <CallStrip view={view} cup={cup} />
                    </>
                )}
        </section>
    );
}

function CheckIn({ view, invitation }: Pick<TournamentScreen, 'view' | 'invitation'>) {
    return (
        <div className="cup-check-in">
            <section>
                <h2>Checked in · {view.entrants.filter((entry) => entry.present).length}</h2>
                <ul>
                    {view.entrants.map((entry) => (
                        <li key={entry.id}>
                            <bdi>{screenLabel(view, entry.id)}</bdi>
                            {!entry.present && <small>Away</small>}
                        </li>
                    ))}
                </ul>
                <p>No phone? Ask the host to add you.</p>
            </section>
            {invitation && (
                <div>
                    <h2>Scan to join</h2>
                    <InvitationQr link={invitation} />
                </div>
            )}
        </div>
    );
}

interface BroadcastProps {
    readonly view: TournamentView;
    readonly game: AssignmentView;
    readonly final: boolean;
}

function Broadcast({ view, game, final }: BroadcastProps) {
    const { players, table, physical, ready } = game;
    const { match, paused } = game.view;
    const names = players.map((id) => screenLabel(view, id));
    const side = match?.position.side;
    const status = match?.result
        ? turnLabel(game.view)
        : physical
        ? reportLabel(physical)
        : paused
        ? 'Paused · reconnecting'
        : side === undefined
        ? 'Called · ' + ready.length + ' of 2 ready'
        : names[side] + ' to move';
    return (
        <section className="night-round" data-game={game.view.game} aria-label={'Table ' + table}>
            <h2>
                {final && 'Final · '}Table {table} · {equipmentLabel(game)}
                {view.mixedGames && ' · ' + nightGames[game.view.game]}
            </h2>
            <p>{names.join(' vs ')}</p>
            <strong data-turn={paused || match?.result ? undefined : side}>{status}</strong>
            {match && (
                <div className="play">
                    <RoundBoard key={match.id} view={game.view} ended={!!match.result} />
                </div>
            )}
        </section>
    );
}

function useTableBoards(cup: CupView | null, mode: TournamentScreen['mode']) {
    const [shown, setShown] = useState('');
    // Each TV poll replaces the view. Match IDs stay stable through polls and change on a replay.
    const idleFinish = cup && !cup.assignments.length
        ? cup.finishes.map((finish) => finish.view.match?.id).join(',')
        : '';
    useEffect(() => {
        if (idleFinish && idleFinish !== shown) {
            return createDefaultTimers().schedule(() => setShown(idleFinish), 12000);
        }
    }, [idleFinish, shown]);

    if (!cup) {
        return [];
    }
    if (mode === 'auto' && idleFinish && idleFinish === shown) {
        return [];
    }
    return [...cup.assignments, ...cup.finishes].sort((a, b) => a.table - b.table);
}
