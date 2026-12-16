import { step, type Participant } from '../play/participant.ts';
import { computeDistance, type PlayObject, type PlaySpace } from '../play/play-space.ts';
import { ArrivalSensors } from './arrivals.ts';
import type {
    inputTriggers,
    ObjectRule,
    RuleAction,
    RuleCondition,
    VariableWrite
} from './object-rule.ts';

interface RuleEvent {
    readonly source: PlayObject;
    readonly player: Participant;
    readonly events: Record<typeof inputTriggers[number], boolean>;
    readonly firstPlayer: boolean;
}

interface Continuation {
    readonly player: Participant | undefined;
    readonly rule: ObjectRule;
    readonly index: number;
}

const maxPending = 1024;

export class RuleTimeline {
    private tick = 0;
    private readonly arrivals = new ArrivalSensors();
    private pending = 0;
    private readonly waits = new Map<number, Continuation[]>();
    private readonly due = new Map<ObjectRule, Continuation[]>();
    private readonly states = new Map<PlayObject, string>();
    private readonly counts = new Map<PlayObject, number>();
    private readonly variables = new Map<PlayObject, Map<string, number>>();

    beginTick(tick: number, players: readonly Participant[], space?: PlaySpace) {
        this.tick = tick;
        this.arrivals.sample(space);
        this.due.clear();
        const ready = this.waits.get(tick);
        if (!ready) {
            return;
        }
        this.waits.delete(tick);
        this.pending -= ready.length;
        for (const next of ready) {
            const entries = this.due.get(next.rule) ?? [];
            if (next.player && players.includes(next.player)) {
                entries.push(next);
            }
            else if (next.rule.trigger === 'Timer') {
                entries.push({ ...next, player: undefined });
            }
            this.due.set(next.rule, entries);
        }
    }

    // Resume at the rule's original position so concurrent actions still see earlier changes.
    *actions(event: RuleEvent): Generator<RuleAction> {
        for (const rule of event.source.item.rules) {
            for (const next of this.due.get(rule) ?? []) {
                if (next.player ? next.player === event.player : event.firstPlayer) {
                    yield* this.sequence(next);
                }
            }
            if (this.triggered(rule, event) && this.matches(rule.condition, event)) {
                yield* this.sequence({ player: event.player, rule, index: 0 });
            }
        }
    }

    setState(target: PlayObject, name: string) {
        this.states.set(target, name);
    }

    addCount(target: PlayObject, amount: number) {
        this.counts.set(target, (this.counts.get(target) ?? 0) + amount);
    }

    writeVariable(target: PlayObject, action: VariableWrite) {
        const values = this.variables.get(target) ?? new Map<string, number>();
        const current = action.kind === 'Set variable' ? 0 : values.get(action.name) ?? 0;
        values.set(action.name, Math.max(-9999, Math.min(9999, current + action.amount)));
        this.variables.set(target, values);
    }

    private triggered(rule: ObjectRule, { source, player, events, firstPlayer }: RuleEvent) {
        switch (rule.trigger) {
            case 'Creation arrives':
            case 'Cargo arrives':
                return firstPlayer && this.arrivals.triggered(source, rule.trigger);
            case 'Timer':
                return firstPlayer && this.tick % Math.round(rule.seconds / step) === 0;
            case 'Proximity': {
                const inside = computeDistance(player.driver?.box ?? player.pedestrian, source.box) <= rule.radius;
                const previous = player.near.has(rule);
                if (inside) {
                    player.near.add(rule);
                }
                else {
                    player.near.delete(rule);
                }
                return inside && !previous;
            }
            default:
                return events[rule.trigger];
        }
    }

    private matches(condition: RuleCondition | undefined, { source, player }: RuleEvent) {
        switch (condition?.kind) {
            case undefined:
                return true;
            case 'Open':
                return source.open;
            case 'Closed':
                return !source.open;
            case 'Driving':
                return !!player.driver;
            case 'Has item':
                return player.inventory.has(condition.name);
            case 'On team':
                return player.team === condition.name;
            case 'State is':
                return this.states.get(source) === condition.name;
            case 'Count at least':
                return (this.counts.get(source) ?? 0) >= condition.amount;
            case 'Variable equals':
            case 'Variable below':
            case 'Variable at least': {
                const value = this.variables.get(source)?.get(condition.name) ?? 0;
                if (condition.kind === 'Variable equals') {
                    return value === condition.amount;
                }
                return condition.kind === 'Variable below' ? value < condition.amount : value >= condition.amount;
            }
        }
    }

    private *sequence({ player, rule, index }: Continuation): Generator<RuleAction> {
        for (; index < rule.actions.length; index++) {
            const action = rule.actions[index];
            if (action.kind !== 'Wait') {
                if (player || !needsPlayer(action)) {
                    yield action;
                }
                continue;
            }
            if (this.pending >= maxPending) {
                player?.hint('Too many waiting rules. Try fewer timers.', this.tick);
                return;
            }
            const dueTick = this.tick + Math.round(action.seconds / step);
            const entries = this.waits.get(dueTick) ?? [];
            entries.push({ player, rule, index: index + 1 });
            this.waits.set(dueTick, entries);
            this.pending++;
            return;
        }
    }
}

function needsPlayer(action: RuleAction) {
    switch (action.kind) {
        case 'Give item':
        case 'Join team':
        case 'Drive':
        case 'Pick up':
        case 'Bounce':
        case 'Teleport':
            return true;
        default:
            return false;
    }
}
