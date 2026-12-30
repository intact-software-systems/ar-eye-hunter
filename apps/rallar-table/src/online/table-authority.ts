import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';

import { createMatch, playTurn, resign, type Seat, type TableRules, type TurnState } from '../table-match.ts';
import type { TableParticipant } from '../table-participants.ts';
import {
    isAcknowledgement,
    isTableSnapshot,
    sameParticipant,
    seatOf,
    type PositionDecoder,
    type TableAcknowledgement,
    type TableIntent,
    type TableSnapshot
} from './table-protocol.ts';

export namespace TableAuthority {
    export interface Config<P extends TurnState, A> {
        readonly rules: TableRules<P, A>;
        readonly owner: string;
        readonly epoch: number;
        readonly newId: () => string;
    }
}

/** The creator's in-memory decisions, including rejected and replayed commands. */
export class TableAuthority<P extends TurnState, A> {
    private readonly config: TableAuthority.Config<P, A>;
    private readonly decisions = new Map<string, TableAcknowledgement>();
    private current: TableSnapshot<P>;

    constructor(config: TableAuthority.Config<P, A>) {
        this.config = config;
        this.current = {
            game: config.rules.id,
            version: config.rules.version,
            epoch: config.epoch,
            serial: 0,
            previousMatchId: null,
            seats: [null, null],
            votes: [],
            acknowledgements: [],
            phase: 'lobby',
            match: createMatch(config.rules, config.newId())
        };
    }

    saveForReload(key: string): void {
        try {
            sessionStorage.removeItem(key);
            sessionStorage.setItem(
                key,
                JSON.stringify({
                    snapshot: this.current,
                    decisions: Array.from(this.decisions.values())
                })
            );
        }
        catch {
            // Storage may be unavailable. A missing checkpoint must never start a replacement match.
        }
    }

    restore(key: string, isPosition: PositionDecoder<P>): boolean {
        try {
            const saved = sessionStorage.getItem(key);
            sessionStorage.removeItem(key);
            if (!saved) {
                return false;
            }
            const value: ApiJsonValue = JSON.parse(saved);
            if (!isApiJsonObject(value)) {
                return false;
            }
            const { snapshot, decisions } = value;
            if (
                !isTableSnapshot(snapshot, this.config.rules, isPosition) ||
                snapshot.epoch !== this.config.epoch ||
                (snapshot.phase !== 'lobby' && seatOf(snapshot, this.config.owner) === undefined) ||
                !Array.isArray(decisions) || !decisions.every(isAcknowledgement)
            ) {
                return false;
            }
            for (const ack of decisions) {
                this.decisions.set(JSON.stringify([ack.principalId, ack.matchId, ack.id]), ack);
            }
            this.current = snapshot;
            return true;
        }
        catch {
            return false;
        }
    }

    snapshot(): TableSnapshot<P> {
        return this.current;
    }

    decide(
        sender: TableParticipant,
        intent: TableIntent<A>,
        participants: readonly TableParticipant[]
    ): TableSnapshot<P> {
        if (!participants.some((participant) => sameParticipant(participant, sender))) {
            return this.current;
        }
        const key = JSON.stringify([sender.principalId, intent.matchId, intent.id]);
        const prior = this.decisions.get(key);
        if (prior) {
            return {
                ...this.current,
                acknowledgements: [...this.current.acknowledgements.filter((ack) => ack.id !== prior.id), prior]
            };
        }
        const previous = this.current;
        const reason = this.applyIntent(sender, intent, participants);
        const ack: TableAcknowledgement = {
            principalId: sender.principalId,
            matchId: intent.matchId,
            id: intent.id,
            kind: intent.kind,
            accepted: reason === '',
            reason
        };
        this.decisions.set(key, ack);
        this.current = {
            ...this.current,
            serial: this.current === previous ? previous.serial : previous.serial + 1,
            acknowledgements: [
                ...previous.acknowledgements.filter((entry) =>
                    entry.principalId !== sender.principalId || (entry.kind === 'ready') !== (intent.kind === 'ready')
                ),
                ack
            ]
        };
        return this.current;
    }

    private applyIntent(
        sender: TableParticipant,
        intent: TableIntent<A>,
        participants: readonly TableParticipant[]
    ): string {
        const snapshot = this.current;
        if (
            intent.game !== snapshot.game || intent.version !== snapshot.version ||
            intent.matchId !== snapshot.match.id || intent.revision !== snapshot.match.revision
        ) {
            return 'Game or revision changed. Synchronize with the host.';
        }
        if (intent.kind === 'ready') {
            return this.confirmReady(sender, participants);
        }
        const seat = seatOf(snapshot, sender.principalId);
        if (seat === undefined || !sameParticipant(snapshot.seats[seat], sender)) {
            return 'Your session has not confirmed this seat.';
        }
        if (
            !snapshot.seats.every((seated) => participants.some((participant) => sameParticipant(participant, seated)))
        ) {
            return 'Both players must be connected and ready.';
        }
        if (intent.kind === 'rematch') {
            return this.voteRematch(sender);
        }
        if (snapshot.phase !== 'active') {
            return 'The game is not active.';
        }
        const match = intent.kind === 'resign' ? resign(snapshot.match, seat) : intent.kind === 'turn'
            ? playTurn(this.config.rules, snapshot.match, {
                id: intent.matchId,
                revision: intent.revision,
                seat,
                action: intent.action
            })
            : snapshot.match;
        if (match === snapshot.match) {
            return 'Illegal move or wrong turn.';
        }
        this.current = match.result
            ? { ...snapshot, phase: 'finished', match: { ...match, result: match.result } }
            : { ...snapshot, phase: 'active', match };
        return '';
    }

    private confirmReady(sender: TableParticipant, participants: readonly TableParticipant[]): string {
        const snapshot = this.current;
        const assignedSeat = seatOf(snapshot, sender.principalId);
        const seat: Seat = assignedSeat ?? (sender.principalId === this.config.owner ? 0 : 1);
        const occupied = snapshot.seats[seat];
        if (
            occupied &&
            (occupied.principalId !== sender.principalId ||
                (!sameParticipant(occupied, sender) &&
                    participants.some((participant) => sameParticipant(participant, occupied))))
        ) {
            return 'This seat is already occupied.';
        }
        if (sameParticipant(occupied, sender)) {
            return '';
        }
        const seats: TableSnapshot<P>['seats'] = seat === 0
            ? [sender, snapshot.seats[1]]
            : [snapshot.seats[0], sender];
        // A confirmed seat survives a presence gap. Each turn still requires both sessions to be live.
        if (snapshot.phase === 'lobby' && seats[0] && seats[1]) {
            this.current = snapshot.match.result
                ? { ...snapshot, seats, phase: 'finished', match: { ...snapshot.match, result: snapshot.match.result } }
                : { ...snapshot, seats, phase: 'active' };
        }
        else {
            this.current = { ...snapshot, seats };
        }
        return '';
    }

    private voteRematch(sender: TableParticipant): string {
        const snapshot = this.current;
        if (snapshot.phase !== 'finished') {
            return 'Complete the current game first.';
        }
        if (snapshot.votes.includes(sender.principalId)) {
            return '';
        }
        const votes = [...snapshot.votes, sender.principalId];
        if (votes.length < 2) {
            this.current = { ...snapshot, votes };
            return '';
        }
        const match = createMatch(this.config.rules, this.config.newId());
        const seats: TableSnapshot<P>['seats'] = [snapshot.seats[1], snapshot.seats[0]];
        const next = { ...snapshot, previousMatchId: snapshot.match.id, match, seats, votes: [] };
        this.current = match.result
            ? { ...next, phase: 'finished', match: { ...match, result: match.result } }
            : { ...next, phase: 'active' };
        return '';
    }
}
