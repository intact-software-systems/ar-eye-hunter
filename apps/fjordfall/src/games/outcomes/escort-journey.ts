import type { Participant } from '../../play/participant.ts';
import type { PlayObject } from '../../play/play-object.ts';
import type { GameDefinition } from '../game-definition.ts';
import type { GameSession } from '../session/game-session.ts';
import { move, near } from './adventure-movement.ts';

interface EscortRoute {
    readonly frame: GameSession.Tick;
    readonly home: PlayObject;
    readonly lift: PlayObject | undefined;
    readonly village: boolean;
}
export class EscortJourney {
    private readonly arrived = new Set<string>();
    instruction = '';
    progress = '';
    private liftAt?: number;
    private escort?: Participant;
    private reunion?: { readonly helper: string; readonly number: number; readonly name: string; };
    messageFor(player: Participant, instruction: string) {
        if (!this.reunion) {
            return instruction;
        }
        const { helper, number, name } = this.reunion;
        const who = player.id === helper ? 'You' : 'Player ' + number;
        return who + ' brought ' + name + ' home';
    }
    private passenger?: PlayObject;

    advance(frame: GameSession.Tick, [first, second, home]: PlayObject[], outcome: GameDefinition['outcome']) {
        const migration = outcome === 'The Great Migration';
        const group = migration ? [first, second] : [first];
        if (!this.passenger) {
            this.instruction = migration
                ? 'Find both animals and bring each to the meadow.'
                : 'Meet the villager ahead. Try the dragon, stairs or lift.';
            for (const actor of group) {
                const player = frame.players.find((p) => near(p, actor));
                if (player && !this.arrived.has(actor.item.id) && !actor.heldBy && !actor.carrier) {
                    this.escort = player;
                    this.passenger = actor;
                    break;
                }
            }
        }
        if (this.escort && this.passenger) {
            this.travel({
                frame,
                home,
                lift: migration ? undefined : second,
                village: outcome === 'The Floating Village'
            });
        }
        this.progress = 'Home ' + this.arrived.size + ' / ' + group.length;
        return this.arrived.size === group.length;
    }
    private travel({ frame, home, lift, village }: EscortRoute) {
        const player = this.escort!;
        const actor = this.passenger!;
        if (!frame.players.includes(player) || actor.heldBy || actor.carrier) {
            if (!actor.heldBy && !actor.carrier) {
                move(actor, actor.item, actor.floor + actor.placementHeight);
            }
            if (lift && this.liftAt !== undefined) {
                move(lift, lift.item, lift.floor + lift.placementHeight);
            }
            this.liftAt = undefined;
            this.passenger = undefined;
            this.escort = undefined;
            return;
        }
        if (lift && this.liftAt === undefined && near(player, lift) && !player.driver) {
            this.liftAt = frame.tick;
        }
        if (lift && this.liftAt !== undefined) {
            this.instruction = 'Up to the village!';
            const remaining = Math.max(1, 120 - (frame.tick - this.liftAt));
            move(lift, {
                x: lift.box.x + (home.box.x - lift.box.x) / remaining,
                z: lift.box.z + (home.box.z - lift.box.z) / remaining
            }, lift.elevation + (home.elevation - lift.elevation) / remaining);
            move(actor, lift.box, lift.deck);
            if (remaining > 1) {
                return;
            }
        }
        else {
            this.instruction = actor.item.name + ' is with you. Reach ' + home.item.name + '.';
            const position = player.driver?.box ?? player.pedestrian;
            move(
                actor,
                { x: position.x + .62, z: position.z },
                player.driver?.deck ?? player.floor + player.altitude + .25
            );
            if (!near(player, home)) {
                return;
            }
        }

        const x = home.box.x + (this.arrived.size ? 1 : -1);
        // Leave a gap in front of both the house and the docked lift.
        const front = Math.max(home.box.depth, lift?.box.depth ?? 0) / 2;
        const z = village ? home.box.z + front + actor.box.depth / 2 + .2 : home.box.z;
        move(actor, { x, z }, home.elevation);
        actor.lit = true;
        if (village) {
            this.reunion = { helper: player.id, number: frame.players.indexOf(player) + 1, name: actor.item.name };
        }
        this.arrived.add(actor.item.id);
        this.passenger = undefined;
        this.escort = undefined;
    }
}
