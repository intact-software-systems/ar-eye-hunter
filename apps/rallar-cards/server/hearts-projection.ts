import type { TemporaryGameProjection, TemporaryGameTurn } from '@shared-server/game/temporary-game.ts';
import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';

import { seats } from '../src/card-seats.ts';
import { toPrivateHand, type HeartsHand } from '../src/hearts/hearts-hand.ts';
import { computeScores, type HeartsScores } from '../src/hearts/hearts-scores.ts';
import type { HeartsView, PublicHeartsView } from '../src/hearts/hearts-view.ts';
import { interrupted, isOnline, onlineCount } from './card-table.ts';
import {
    canDeal,
    readHeartsDestination,
    replay,
    type Match
} from './hearts-match.ts';

export function toHeartsPublication(
    { state, snapshot, now }: TemporaryGameTurn<Match>
): TemporaryGameProjection | null {
    if (!state || state.rematch || interrupted(state, now) || snapshot.group.eventRoom) {
        return null;
    }
    const { current: { table }, scored } = computeHandScores(state);
    if (scored?.winner !== undefined) {
        return null;
    }
    const trick = table.trick.length ? table.trick : table.lastTrick;
    const view: PublicHeartsView = {
        trick: trick.map(({ seat, card }) => ({ seat, card })),
        penalties: scored?.hand ?? table.penalties,
        scores: scored?.total ?? state.scores
    };
    return {
        matchId: state.id,
        started: state.started,
        sessionIds: state.roster.map((player) => player.sessionId),
        view
    };
}

export function toHeartsView(turn: TemporaryGameTurn<Match>): HeartsView {
    const { state, snapshot, sessionId, now } = turn;
    const destination = readHeartsDestination(snapshot.group, state);
    const active = readRallarGameParticipants(snapshot, now);
    const online = onlineCount(state?.roster ?? active, active);
    const authority = { event: !!destination, canDeal: canDeal(snapshot, sessionId, now) };
    if (!state || interrupted(state, now)) {
        return {
            interrupted: state !== null,
            online,
            ...authority,
            seat: null,
            match: '',
            number: 0,
            table: null,
            hand: null,
            scores: [0, 0, 0, 0],
            winner: null,
            ready: 0,
            voted: false
        };
    }
    const seat = seats.find((index) =>
        state.roster[index].sessionId === sessionId &&
        isOnline(state.roster[index], active)
    ) ?? null;
    const { current, scored } = computeHandScores(state);
    const { table } = current;
    const ready = state.rematch?.players.filter((player) => player.ready) ?? [];
    return {
        interrupted: false,
        online,
        ...authority,
        seat,
        match: seat === null ? '' : state.id,
        number: state.number,
        table: scored ? { ...table, penalties: scored.hand } : table,
        hand: seat === null ? null : toPrivateHand(current, seat),
        scores: scored?.total ?? state.scores,
        winner: scored?.winner ?? null,
        ready: ready.length,
        voted: ready.some((player) => player.sessionId === sessionId)
    };
}

interface HandScores {
    readonly current: HeartsHand;
    readonly scored: HeartsScores | undefined;
}

function computeHandScores(state: Match): HandScores {
    const current = replay(state);
    const { table } = current;
    const scored = table.tricksPlayed === 13 ? computeScores(table.penalties, state.scores) : undefined;
    return { current, scored };
}
