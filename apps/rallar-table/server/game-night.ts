import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import * as classics from '../src/games.ts';
import { createReferee } from './create-referee.ts';
import type { VerifiedPlayer } from './verify-player.ts';

interface Title {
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

/** Checkers is missing: its moves are in the room, and a table of this server ends a minute after a player goes away. */
const playerHosted = Object.values(classics).filter((game) => game !== classics.checkersGame);

function selectTitle(player: VerifiedPlayer): Title | undefined {
    const referee = createReferee(player);
    if (
        referee ||
        (player.count === 2 &&
            playerHosted.some((game) => game.id === player.gameId && game.version === player.version))
    ) {
        return { game: player.gameId, version: player.version, referee };
    }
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
            series: this.series,
            proposal: proposal && {
                id: proposal.id,
                game: proposal.title.game,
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
        const { kind, game, version, id, revision } = command;
        const proposal = this.proposal;
        if (kind !== 'suggest' && kind !== 'agree' && kind !== 'decline') {
            if (!proposal) {
                this.title.referee?.accept(actor, command);
            }
            return;
        }
        if (command.series !== this.series) {
            return;
        }
        if (kind === 'suggest') {
            if (
                proposal || typeof game !== 'string' || game === this.title.game || typeof version !== 'number' ||
                typeof id !== 'string' || !id || typeof revision !== 'number' || !Number.isSafeInteger(revision) ||
                revision < 0
            ) {
                return;
            }
            // The two directors attest to the same result. A referee can verify it directly.
            if (this.title.referee) {
                const match = this.title.referee.read(actor).match;
                if (!match?.result || match.id !== id || match.revision !== revision) {
                    return;
                }
            }
            const title = selectTitle({ ...this.table, gameId: game, version });
            if (title) {
                this.proposal = { id: crypto.randomUUID(), matchId: id, revision, title, votes: new Set([actor]) };
            }
            return;
        }
        if (!proposal || command.proposal !== proposal.id) {
            return;
        }
        if (kind === 'decline') {
            this.proposal = undefined;
            return;
        }
        if (
            proposal.matchId !== id || proposal.revision !== revision || proposal.title.game !== game ||
            proposal.title.version !== version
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
}
