import type { Participant } from '../play/participant.ts';
import type { PlaySpace } from '../play/physics/play-space.ts';
import type { PlayObject } from '../play/play-object.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import type {
    GameDefinition,
    GameStatus,
    Objective,
    Score
} from './game-definition.ts';
import { GameSeries } from './game-series.ts';
import { hasDistinctPlayers } from './has-distinct-players.ts';
import { objectiveContacts } from './objective-contacts.ts';
import { ObjectiveProgress, type Run } from './objective-progress.ts';
import { AdventureRun } from './outcomes/adventure-run.ts';

export namespace GameSession {
    export interface Tick {
        readonly tick: number;
        readonly players: readonly Participant[];
        readonly objects: ReadonlyMap<string, PlayObject>;
        readonly space: PlaySpace;
    }

    export interface Contact {
        readonly tick: number;
        readonly player: Participant;
        readonly goal: Objective;
        readonly target: PlayObject;
        readonly space: PlaySpace;
    }
}

export class GameSession {
    private readonly definition: GameDefinition;
    private readonly adventure?: AdventureRun;
    private readonly runs = new Map<string, Run>();
    private winner = '';
    private endTick = 0;
    private readonly progress: ObjectiveProgress;
    private readonly series?: GameSeries;
    constructor(definition: GameDefinition, objects: readonly WorldObject[] = []) {
        this.definition = definition;
        if (definition.outcome) {
            this.adventure = new AdventureRun(definition);
        }
        if (definition.rounds && definition.rounds > 1) {
            this.series = new GameSeries(definition.rounds);
        }
        this.progress = new ObjectiveProgress(definition, objects);
    }
    get diving() {
        return this.definition.diving;
    }
    get pairedBuild() {
        return this.definition.teams && this.progress.sites.length === 2;
    }
    builtTogether(id: string) {
        return this.progress.built.size === this.progress.sites.length && this.progress.builders.size > 1 &&
            this.progress.builders.has(id);
    }
    get intermission() {
        return this.series?.intermission;
    }
    restart(tick: number) {
        if (!this.series?.restart(tick)) {
            return false;
        }
        this.runs.clear();
        this.progress.switches.clear();
        this.progress.built.clear();
        this.progress.builders.clear();
        this.winner = '';
        this.endTick = 0;
        return true;
    }
    syncPlayers(players: readonly Participant[]) {
        for (const id of this.runs.keys()) {
            if (!players.some((player) => player.id === id)) {
                this.runs.delete(id);
            }
        }
        for (const player of players) {
            this.run(player);
        }
    }
    private run(player: Participant) {
        let run = this.runs.get(player.id);
        if (!run) {
            run = { earned: new Set(), points: 0, team: '', spawn: player.pedestrian };
            this.runs.set(player.id, run);
        }
        run.team = this.definition.teams ? player.team || 'Together' : player.id;
        return run;
    }
    private scores(): Score[] {
        const totals = new Map<string, number>();
        for (const run of this.runs.values()) {
            totals.set(run.team, (totals.get(run.team) ?? 0) + run.points);
        }
        // A finished structure belongs to its team even when the builder leaves.
        for (const { name, points } of this.progress.built.values()) {
            const current = totals.get(name);
            if (current !== undefined) {
                totals.set(name, current + points);
            }
        }
        return [...totals].map(([name, points]) => ({ name, points })).sort((a, b) =>
            b.points - a.points || (a.name < b.name ? -1 : 1)
        );
    }
    advance(frame: GameSession.Tick) {
        const { tick, players } = frame;
        if (this.adventure) {
            if (!this.winner && this.adventure.advance(frame)) {
                this.winner = 'Together won';
            }
            return;
        }
        if (this.winner) {
            return;
        }
        if (this.definition.seconds && tick >= this.definition.seconds * 60) {
            this.winner = 'Time is up';
            this.endTick = tick;
            this.series?.finish(tick, this.scores());
            return;
        }
        this.progress.switches.clear();
        const winners = new Set<string>();
        for (const player of players) {
            const run = this.run(player);
            if (objectiveContacts(frame, { player, run, definition: this.definition, progress: this.progress })) {
                winners.add(run.team);
            }
        }
        const pads = this.definition.objectives.filter((goal) => goal.kind === 'Switch');
        if (this.progress.sites.length && this.progress.built.size === this.progress.sites.length) {
            winners.add('Together');
        }
        if (pads.length && this.progress.switches.size === pads.length && hasDistinctPlayers(this.progress.switches)) {
            winners.add('Together');
        }
        for (const score of this.scores()) {
            if (!this.progress.steps && this.definition.goal && score.points >= this.definition.goal) {
                winners.add(score.name);
            }
        }
        if (winners.size) {
            this.winner = [...winners].sort().join(' + ') + ' won';
            this.endTick = tick;
            this.series?.finish(tick, this.scores());
        }
    }
    hasEarned(playerId: string, object: string) {
        return this.runs.get(playerId)?.earned.has(object) ?? false;
    }

    nextObjective(player: Participant) {
        const run = this.runs.get(player.id);
        if (run && !this.winner) {
            return this.progress.steps?.[run.earned.size]?.goal.object;
        }
    }
    status(player: Participant, tick: number): GameStatus {
        const run = this.run(player);
        const current = this.scores();
        const scores = this.series?.standings(current) ?? current;
        const next = this.progress.steps?.[run.earned.size];
        const total = this.definition.objectives.filter((goal) => goal.kind !== 'Hazard').length;
        const progress = next ? next.progress : this.progress.sites.length
            ? 'Built ' + this.progress.built.size + ' / ' + this.progress.sites.length
            : run.earned.size + ' / ' + total;
        return {
            scores,
            seconds: Math.max(0, this.definition.seconds - Math.floor((this.endTick || tick) / 60)),
            result: this.series?.result(this.winner, tick) ?? this.winner,
            instruction: this.adventure?.messageFor(player) ?? next?.instruction ?? this.definition.instructions,
            place: scores.findIndex((score) => score.name === run.team) + 1,
            progress: this.adventure?.progress ?? this.series?.progress(progress) ?? progress,
            inventory: [...player.inventory].slice(0, 64)
        };
    }
}
