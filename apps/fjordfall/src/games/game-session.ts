import type { Participant } from '../play/participant.ts';
import { computeDistance, walkingFootprint, type PlayObject, type WalkingPosition } from '../play/play-space.ts';
import type { GameDefinition, GameStatus, Objective, Score } from './game-definition.ts';

interface Run {
    readonly earned: Set<string>;
    points: number;
    team: string;
    spawn: WalkingPosition;
}
export class GameSession {
    private readonly definition: GameDefinition;
    private readonly runs = new Map<string, Run>();
    private winner = '';
    private endTick = 0;
    private readonly switches = new Map<string, string>();
    private readonly checkpoints: Objective[];
    constructor(definition: GameDefinition) {
        this.definition = definition;
        this.checkpoints = definition.objectives.filter((goal) => goal.kind === 'Checkpoint');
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
            run = { earned: new Set(), points: 0, team: '', spawn: { point: player.pedestrian, floor: player.floor } };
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
        return [...totals].map(([name, points]) => ({ name, points })).sort((a, b) =>
            b.points - a.points || (a.name < b.name ? -1 : 1)
        );
    }
    advance(tick: number, players: readonly Participant[], objects: ReadonlyMap<string, PlayObject>) {
        if (this.winner) {
            return;
        }
        if (this.definition.seconds && tick >= this.definition.seconds * 60) {
            this.winner = 'Time is up';
            this.endTick = tick;
            return;
        }
        this.switches.clear();
        const winners = new Set<string>();
        for (const player of players) {
            const run = this.run(player);
            for (const objective of this.definition.objectives) {
                const target = objects.get(objective.object);
                if (
                    !target || target.broken ||
                    computeDistance(player.driver?.box ?? player.pedestrian, target.box) > 0.21
                ) {
                    continue;
                }
                if (this.contact(player, objective, target)) {
                    winners.add(run.team);
                }
            }
        }
        const pads = this.definition.objectives.filter((goal) => goal.kind === 'Switch');
        if (pads.length && this.switches.size === pads.length && new Set(this.switches.values()).size === pads.length) {
            winners.add('Together');
        }
        for (const score of this.scores()) {
            if (this.definition.goal && score.points >= this.definition.goal) {
                winners.add(score.name);
            }
        }
        if (winners.size) {
            this.winner = [...winners].sort().join(' + ') + ' won';
            this.endTick = tick;
        }
    }
    private contact(player: Participant, goal: Objective, target: PlayObject) {
        const run = this.run(player);
        if (goal.kind === 'Switch') {
            this.switches.set(goal.object, player.id);
        }
        if (goal.kind === 'Hazard') {
            player.driver = undefined;
            player.pedestrian = run.spawn.point;
            player.floor = run.spawn.floor;
            player.altitude = 0;
            player.impulse = 0;
            player.mounted = false;
            player.thirdPerson = false;
            return false;
        }
        if (run.earned.has(goal.object)) {
            return false;
        }
        const checkpoint = this.checkpoints.find((next) => !run.earned.has(next.object));
        if (goal.kind === 'Checkpoint' && checkpoint !== goal) {
            return false;
        }
        const finish = goal.kind === 'Finish' || goal.kind === 'Deliver';
        if (finish && checkpoint) {
            return false;
        }
        if (goal.kind === 'Deliver' && !player.inventory.delete(goal.item)) {
            return false;
        }
        if (goal.kind === 'Collect') {
            player.inventory.add(goal.item || target.item.name);
        }
        if (goal.kind === 'Checkpoint' || goal.kind === 'Spawn') {
            run.spawn = { point: walkingFootprint(target.box), floor: target.floor };
        }
        run.earned.add(goal.object);
        run.points += goal.points;
        target.lit = true;
        return finish;
    }
    status(player: Participant, tick: number): GameStatus {
        const run = this.run(player);
        const scores = this.scores();
        const total = this.definition.objectives.filter((goal) => goal.kind !== 'Hazard').length;
        return {
            scores,
            seconds: Math.max(0, this.definition.seconds - Math.floor((this.endTick || tick) / 60)),
            result: this.winner,
            instruction: this.definition.instructions,
            place: scores.findIndex((score) => score.name === run.team) + 1,
            progress: run.earned.size + ' / ' + total,
            inventory: [...player.inventory].slice(0, 64)
        };
    }
}
