import type { Participant } from '../play/participant.ts';
import {
    computeDistance,
    computePlaySpace,
    overlapsHeight,
    resolveExit,
    resolveSpawn,
    touchesSolid,
    type PlayObject,
    type PlaySpace
} from '../play/play-space.ts';
import type { GroundPoint, WorldObject } from '../world/fjord-world.ts';
import { overlaps } from '../world/footprint.ts';
import type {
    GameDefinition,
    GameStatus,
    Objective,
    Score
} from './game-definition.ts';
import { GameSeries } from './game-series.ts';
import { questSteps } from './quest.ts';

interface Run {
    readonly earned: Set<string>;
    points: number;
    team: string;
    spawn: GroundPoint;
}

function touchesObjective(player: Participant, target: PlayObject) {
    const body = player.driver?.box ?? player.pedestrian;
    if (target.item.solid) {
        return touchesSolid(body, target.box, !!player.driver);
    }
    return player.driver ? overlaps(body, target.box) : computeDistance(body, target.box) <= 0.21;
}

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
    private readonly runs = new Map<string, Run>();
    private winner = '';
    private endTick = 0;
    private readonly switches = new Map<string, string[]>();
    private readonly sites: readonly Objective[];
    private readonly built = new Map<string, Score>();
    private readonly builders = new Set<string>();
    private readonly checkpoints: Objective[];
    private readonly steps;
    private readonly series?: GameSeries;
    constructor(definition: GameDefinition, objects: readonly WorldObject[] = []) {
        this.definition = definition;
        if (definition.rounds && definition.rounds > 1) {
            this.series = new GameSeries(definition.rounds);
        }
        this.steps = definition.quest ? questSteps(definition, objects) : undefined;
        this.sites = definition.objectives.filter((goal) => goal.kind === 'Build');
        this.checkpoints = definition.objectives.filter((goal) => goal.kind === 'Checkpoint');
    }
    get diving() {
        return this.definition.diving;
    }
    get pairedBuild() {
        return this.definition.teams && this.sites.length === 2;
    }
    builtTogether(id: string) {
        return this.built.size === this.sites.length && this.builders.size > 1 && this.builders.has(id);
    }
    get intermission() {
        return this.series?.intermission;
    }
    restart(tick: number) {
        if (!this.series?.restart(tick)) {
            return false;
        }
        this.runs.clear();
        this.switches.clear();
        this.built.clear();
        this.builders.clear();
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
        for (const { name, points } of this.built.values()) {
            const current = totals.get(name);
            if (current !== undefined) {
                totals.set(name, current + points);
            }
        }
        return [...totals].map(([name, points]) => ({ name, points })).sort((a, b) =>
            b.points - a.points || (a.name < b.name ? -1 : 1)
        );
    }
    advance({ tick, players, objects, space }: GameSession.Tick) {
        if (this.winner) {
            return;
        }
        if (this.definition.seconds && tick >= this.definition.seconds * 60) {
            this.winner = 'Time is up';
            this.endTick = tick;
            this.series?.finish(tick, this.scores());
            return;
        }
        this.switches.clear();
        const winners = new Set<string>();
        for (const player of players) {
            const run = this.run(player);
            const feet = player.driver?.elevation ?? player.floor + player.altitude;
            for (const objective of this.definition.objectives) {
                const target = objects.get(objective.object);
                if (!target || target.broken || !overlapsHeight(target, feet, player.driver?.bounds.height ?? 1.8)) {
                    continue;
                }
                if (!touchesObjective(player, target)) {
                    continue;
                }
                if (objective.kind === 'Hazard') {
                    // Earlier respawns in this tick have already occupied their landing spots.
                    const others = players.filter((other) => other !== player);
                    const landing = resolveSpawn({
                        ...computePlaySpace(space.objects, others),
                        terrain: space.terrain,
                        diving: space.diving
                    }, run.spawn);
                    player.leaveSeat(landing);
                    break;
                }
                if (this.contact({ player, goal: objective, target, space, tick })) {
                    winners.add(run.team);
                }
            }
        }
        const pads = this.definition.objectives.filter((goal) => goal.kind === 'Switch');
        if (this.sites.length && this.built.size === this.sites.length) {
            winners.add('Together');
        }
        if (pads.length && this.switches.size === pads.length && this.hasDistinctPlayers()) {
            winners.add('Together');
        }
        for (const score of this.scores()) {
            if (!this.steps && this.definition.goal && score.points >= this.definition.goal) {
                winners.add(score.name);
            }
        }
        if (winners.size) {
            this.winner = [...winners].sort().join(' + ') + ' won';
            this.endTick = tick;
            this.series?.finish(tick, this.scores());
        }
    }
    private hasDistinctPlayers() {
        const assigned = new Map<string, string>();
        // A player on two pads can move to the other assignment if someone else covers the first.
        const cover = (pad: string, visited: Set<string>): boolean => {
            for (const player of this.switches.get(pad)!) {
                if (visited.has(player)) {
                    continue;
                }
                visited.add(player);
                const previous = assigned.get(player);
                if (previous === undefined || cover(previous, visited)) {
                    assigned.set(player, pad);
                    return true;
                }
            }
            return false;
        };
        for (const pad of this.switches.keys()) {
            if (!cover(pad, new Set())) {
                return false;
            }
        }
        return true;
    }
    private contact(contact: GameSession.Contact) {
        const { player, goal, target, space, tick } = contact;
        const run = this.run(player);
        if (this.steps && this.steps[run.earned.size]?.goal !== goal) {
            return false;
        }
        if (goal.kind === 'Switch') {
            const occupants = this.switches.get(goal.object) ?? [];
            occupants.push(player.id);
            this.switches.set(goal.object, occupants);
        }
        if (run.earned.has(goal.object)) {
            return false;
        }
        const checkpoint = this.checkpoints.find((next) => !run.earned.has(next.object));
        if (goal.kind === 'Checkpoint' && checkpoint !== goal) {
            return false;
        }
        const finish = goal.kind === 'Finish' || goal.kind === 'Deliver';
        if (!this.steps && finish && checkpoint) {
            return false;
        }
        if (goal.kind === 'Deliver' && !player.inventory.delete(goal.item)) {
            return false;
        }
        if (goal.kind === 'Build') {
            this.build(contact, run);
            return false;
        }
        if (goal.kind === 'Craft') {
            const output = goal.item || target.item.name;
            if (player.inventory.has(output)) {
                player.hint('Already carrying ' + output, tick);
                return false;
            }
            const missing = goal.ingredients.filter((item) => !player.inventory.has(item));
            if (missing.length) {
                player.hint('Find ' + missing.join(' and '), tick);
                return false;
            }
            for (const ingredient of goal.ingredients) {
                player.inventory.delete(ingredient);
            }
            player.inventory.add(output);
            player.hint('Made ' + output, tick);
        }
        if (goal.kind === 'Collect') {
            player.inventory.add(goal.item || target.item.name);
        }
        if (goal.kind === 'Checkpoint' || goal.kind === 'Spawn') {
            run.spawn = target.item.solid ? resolveExit(target, space)?.point ?? run.spawn : target.box;
        }
        run.earned.add(goal.object);
        run.points += goal.points;
        target.lit = true;
        return this.steps ? run.earned.size === this.steps.length : finish;
    }

    private build({ player, goal, target }: GameSession.Contact, run: Run) {
        if (this.built.has(goal.object) || (goal.item && !player.inventory.delete(goal.item))) {
            return;
        }
        this.built.set(goal.object, { name: run.team, points: goal.points });
        this.builders.add(player.id);
        target.altitude = 0;
        target.lit = true;
    }

    hasEarned(playerId: string, object: string) {
        return this.runs.get(playerId)?.earned.has(object) ?? false;
    }

    nextObjective(player: Participant) {
        const run = this.runs.get(player.id);
        if (run && !this.winner) {
            return this.steps?.[run.earned.size]?.goal.object;
        }
    }
    status(player: Participant, tick: number): GameStatus {
        const run = this.run(player);
        const current = this.scores();
        const scores = this.series?.standings(current) ?? current;
        const next = this.steps?.[run.earned.size];
        const total = this.definition.objectives.filter((goal) => goal.kind !== 'Hazard').length;
        const progress = next ? next.progress : this.sites.length
            ? 'Built ' + this.built.size + ' / ' + this.sites.length
            : run.earned.size + ' / ' + total;
        return {
            scores,
            seconds: Math.max(0, this.definition.seconds - Math.floor((this.endTick || tick) / 60)),
            result: this.series?.result(this.winner, tick) ?? this.winner,
            instruction: next?.instruction ?? this.definition.instructions,
            place: scores.findIndex((score) => score.name === run.team) + 1,
            progress: this.series?.progress(progress) ?? progress,
            inventory: [...player.inventory].slice(0, 64)
        };
    }
}
