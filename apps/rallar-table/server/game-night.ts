import {
    isApiJsonObject,
    type ApiJsonObject,
    type ApiJsonValue
} from '../../../packages/shared/api/api-json-value.ts';

import * as classics from '../src/games.ts';
import {
    isClassic,
    resolveAuthority,
    type FriendAuthority
} from '../src/private/private-table-rules.ts';
import { createReferee } from './create-referee.ts';
import type { VerifiedPlayer } from './verify-player.ts';

interface Title {
    readonly authority: FriendAuthority;
    readonly game: string;
    readonly version: number;
    readonly referee: ReturnType<typeof createReferee>;
}

interface Proposal {
    readonly id: string;
    readonly matchId: string;
    readonly revision: number;
    readonly title: Title;
    readonly votes: Set<string>;
}

function selectTitle(player: VerifiedPlayer): Title | undefined {
    const { gameId: game, version, authority } = player;
    if (authority === 'server') {
        const referee = createReferee(player);
        return referee && { game, version, authority, referee };
    }
    if (player.count === 2 && Object.values(classics).some((entry) => entry.id === game && entry.version === version)) {
        return { game, version, authority, referee: undefined };
    }
}

function isServerClassic(title: Title) {
    return title.authority === 'server' && isClassic(title.game);
}

export class GameNight {
    private readonly table: VerifiedPlayer;
    private readonly roster: string[] = [];
    private title: Title;
    private series = '';
    private proposal?: Proposal;

    constructor(table: VerifiedPlayer) {
        const title = selectTitle(table);
        if (!title) {
            throw new RangeError('Unsupported game, version or number of players');
        }
        this.title = title;
        this.table = table;
    }

    requiresServerClassics() {
        return isServerClassic(this.title) || !!this.proposal && isServerClassic(this.proposal.title);
    }

    hasSeat(actor: string) {
        return this.roster.includes(actor);
    }

    join(actor: string) {
        if (this.hasSeat(actor)) {
            return true;
        }
        const reserved = actor !== this.table.owner && !this.roster.includes(this.table.owner) ? 1 : 0;
        if (this.roster.length + reserved >= this.table.count) {
            return false;
        }
        if (this.title.referee && !this.title.referee.join(actor)) {
            return false;
        }
        this.roster.push(actor);
        return true;
    }

    read(actor: string) {
        if (!this.hasSeat(actor)) {
            throw new Error('No seat');
        }
        const { game, referee } = this.title;
        const proposal = this.proposal;
        const update = referee?.read(actor) ?? {
            seat: actor === this.table.owner ? 0 : 1,
            ready: this.roster.length,
            votes: 0,
            voted: false,
            match: undefined
        };
        return {
            ...update,
            game,
            authority: this.title.authority,
            series: this.series,
            proposal: proposal && {
                id: proposal.id,
                game: proposal.title.game,
                authority: proposal.title.authority,
                version: proposal.title.version,
                matchId: proposal.matchId,
                revision: proposal.revision,
                agreed: proposal.votes.has(actor),
                votes: proposal.votes.size
            }
        };
    }

    accept(actor: string, command: ApiJsonValue) {
        if (this.roster.length !== this.table.count || !this.hasSeat(actor) || !isApiJsonObject(command)) {
            return;
        }
        const { kind, series } = command;
        if (isServerClassic(this.title) && series !== this.series) {
            return;
        }
        if (kind === 'turn' || kind === 'resign' || kind === 'rematch') {
            if (!this.proposal) {
                this.title.referee?.accept(actor, command);
            }
            return;
        }
        if (series !== this.series) {
            return;
        }
        if (kind === 'suggest' || kind === 'suggest-server') {
            this.suggest(actor, command);
            return;
        }
        const proposal = this.proposal;
        if (!proposal || command.proposal !== proposal.id) {
            return;
        }
        if (kind === 'decline') {
            this.proposal = undefined;
            return;
        }
        const agree = isServerClassic(proposal.title) ? 'agree-server' : 'agree';
        if (
            kind !== agree || proposal.matchId !== command.id || proposal.revision !== command.revision ||
            proposal.title.game !== command.game || proposal.title.version !== command.version
        ) {
            return;
        }
        proposal.votes.add(actor);
        if (proposal.votes.size === this.table.count) {
            for (const principal of this.roster) {
                proposal.title.referee?.join(principal);
            }
            this.title = proposal.title;
            this.series = crypto.randomUUID();
            this.proposal = undefined;
        }
    }

    private suggest(actor: string, command: ApiJsonObject) {
        const { kind, game, version, id, revision } = command;
        if (
            this.proposal || typeof game !== 'string' || game === this.title.game || typeof version !== 'number' ||
            typeof id !== 'string' || !id || typeof revision !== 'number' || !Number.isSafeInteger(revision) ||
            revision < 0 || (kind === 'suggest-server' && !isClassic(game))
        ) {
            return;
        }
        // Both players attest to a hosted result. A server referee can verify it directly.
        if (this.title.referee) {
            const match = this.title.referee.read(actor).match;
            if (!match?.result || match.id !== id || match.revision !== revision) {
                return;
            }
        }
        const authority = resolveAuthority(game, kind === 'suggest-server' ? 'server' : 'host');
        const title = selectTitle({ ...this.table, gameId: game, version, authority });
        if (title) {
            this.proposal = { id: crypto.randomUUID(), matchId: id, revision, title, votes: new Set([actor]) };
        }
    }
}
