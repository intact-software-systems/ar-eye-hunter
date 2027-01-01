import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';

import type { PartyGame, PartyUpdate } from '../src/party/party-game.ts';
import {
    createMatch,
    playTurn,
    resign,
    type Match,
    type TableRules,
    type TurnState
} from '../src/table-match.ts';

export class Referee<P extends TurnState<number>, A, V extends TurnState<number>> {
    private readonly game: Pick<PartyGame<P, A, V>, 'rules' | 'isAction' | 'view'>;
    private readonly rules: TableRules<P, A>;
    private readonly seats: (string | undefined)[];
    private readonly votes = new Set<string>();
    private match?: Match<P>;
    private readonly owner: string;

    constructor(game: Pick<PartyGame<P, A, V>, 'rules' | 'isAction' | 'view'>, count: number, owner: string) {
        this.game = game;
        this.rules = game.rules(count);
        this.seats = Array(count).fill(undefined);
        this.owner = owner;
    }

    join(actor: string) {
        if (this.seats.includes(actor)) {
            return true;
        }
        const seat = actor === this.owner ? 0 : this.seats.findIndex((name, index) => index > 0 && !name);
        if (seat < 0 || this.match) {
            return false;
        }
        this.seats[seat] = actor;
        if (!this.seats.includes(undefined)) {
            this.match = createMatch(this.rules, crypto.randomUUID());
        }
        return true;
    }

    read(actor: string): PartyUpdate<V> {
        const seat = this.seats.indexOf(actor);
        if (seat < 0) {
            throw new Error('No seat');
        }
        const match = this.match;
        return {
            seat,
            principals: match?.result ? this.seats.filter((name): name is string => !!name) : undefined,
            ready: this.seats.filter(Boolean).length,
            votes: this.votes.size,
            voted: this.votes.has(actor),
            match: match && { ...match, position: this.game.view(match.position, seat) }
        };
    }

    accept(actor: string, command: ApiJsonValue) {
        const seat = this.seats.indexOf(actor);
        const match = this.match;
        if (
            seat < 0 || !match || !isApiJsonObject(command) || command.id !== match.id ||
            command.revision !== match.revision
        ) {
            return;
        }
        switch (command.kind) {
            case 'resign':
                this.match = resign(match, seat, this.seats.length);
                break;
            case 'turn':
                if (this.game.isAction(command.action)) {
                    this.match = playTurn(this.rules, match, {
                        id: match.id,
                        revision: match.revision,
                        seat,
                        action: command.action
                    });
                }
                break;
            case 'rematch':
                if (!match.result) {
                    return;
                }
                this.votes.add(actor);
                if (this.votes.size === this.seats.length) {
                    this.seats.unshift(this.seats.pop());
                    this.votes.clear();
                    this.match = createMatch(this.rules, crypto.randomUUID());
                }
        }
    }
}
