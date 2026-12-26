import { resolveExit } from '../../play/physics/walking-position.ts';
import type { GroundPoint, WorldObject } from '../../world/fjord-world.ts';
import { questSteps } from '../editor/quest.ts';
import type {
    GameDefinition,
    Objective,
    Score
} from '../game-definition.ts';
import type { GameSession } from './game-session.ts';

export interface Run {
    readonly earned: Set<string>;
    points: number;
    team: string;
    spawn: GroundPoint;
}

export class ObjectiveProgress {
    readonly switches = new Map<string, string[]>();
    readonly sites: readonly Objective[];
    readonly built = new Map<string, Score>();
    readonly builders = new Set<string>();
    readonly checkpoints: Objective[];
    readonly steps;
    constructor(definition: GameDefinition, objects: readonly WorldObject[]) {
        this.steps = definition.quest ? questSteps(definition, objects) : undefined;
        this.sites = definition.objectives.filter((goal) => goal.kind === 'Build');
        this.checkpoints = definition.objectives.filter((goal) => goal.kind === 'Checkpoint');
    }
    contact(contact: GameSession.Contact, run: Run) {
        const { player, goal, target, space, tick } = contact;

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
}
