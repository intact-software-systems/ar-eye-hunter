import type { Participant } from '../../play/participant.ts';
import type { PlayObject } from '../../play/play-object.ts';
import type { GameDefinition } from '../game-definition.ts';
import type { GameSession } from '../game-session.ts';

function near(player: Participant, target: PlayObject) {
    const point = player.driver?.box ?? player.pedestrian;
    const height = player.driver?.elevation ?? player.floor + player.altitude;
    return Math.abs(height - target.elevation) < 1.2 &&
        Math.hypot(point.x - target.box.x, point.z - target.box.z) < 1.25;
}

function move(actor: PlayObject, point: { x: number; z: number; }, height: number) {
    actor.box = { ...actor.box, x: point.x, z: point.z };
    actor.altitude = height - actor.floor - actor.placementHeight;
}

export class AdventureRun {
    private readonly arrived = new Set<string>();
    private escort?: Participant;
    private reunion?: { readonly helper: string; readonly number: number; readonly name: string; };
    messageFor(player: Participant) {
        if (!this.reunion) {
            return this.instruction;
        }
        const { helper, number, name } = this.reunion;
        const who = player.id === helper ? 'You' : 'Player ' + number;
        return who + ' brought ' + name + ' home';
    }
    private passenger?: PlayObject;
    private liftAt?: number;
    private readonly game: GameDefinition;
    instruction = '';
    progress = '';
    constructor(game: GameDefinition) {
        this.game = game;
    }
    advance(frame: GameSession.Tick) {
        const [first, second, home] = this.game.objectives.map((goal) => frame.objects.get(goal.object));
        if (!first || !second || !home || first.broken || second.broken || home.broken) {
            this.instruction = 'Return to Build to restore all three drawings.';
            return false;
        }
        if (this.game.outcome === 'The Impossible Railway') {
            return this.railway(frame, [first, second, home]);
        }
        if (this.game.outcome === 'The Sleeping Mountain' || this.game.outcome === 'The Festival of Dragons') {
            return this.wake(frame.players, [first, second, home]);
        }
        if (this.game.outcome === 'The Last Firefly') {
            return this.guide(frame.players, [first, second, home]);
        }
        const migration = this.game.outcome === 'The Great Migration';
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
            this.travel(frame, home, migration ? undefined : second);
        }
        this.progress = 'Home ' + this.arrived.size + ' / ' + group.length;
        return this.arrived.size === group.length;
    }
    private railway(frame: GameSession.Tick, [track, crane, freight]: PlayObject[]) {
        if (!this.arrived.size) {
            track.altitude = -Math.min(.5, track.bounds.height / 2);
            this.instruction = 'Lay the track · reach ' + track.item.name + '.';
            this.progress = 'Track 0 / 1';
            if (frame.players.some((player) => near(player, track))) {
                this.arrived.add(track.item.id);
                track.lit = true;
            }
            return false;
        }
        track.altitude = Math.min(0, track.altitude + .01);
        if (this.liftAt === undefined) {
            this.instruction = 'Step up to the crane · ' + crane.item.name;
            this.progress = 'Track 1 / 1';
            if (frame.players.some((player) => near(player, crane)) && !freight.carrier && !freight.heldBy) {
                this.liftAt = frame.tick;
                crane.lit = true;
            }
            return false;
        }
        if (freight.carrier || freight.heldBy) {
            this.liftAt = undefined;
            return false;
        }
        const age = frame.tick - this.liftAt;
        const target = age <= 70 ? crane : track;
        const height = age <= 70 ? crane.deck : track.deck;
        const remaining = Math.max(1, (age <= 70 ? 71 : 141) - age);
        move(freight, {
            x: freight.box.x + (target.box.x - freight.box.x) / remaining,
            z: freight.box.z + (target.box.z - freight.box.z) / remaining
        }, freight.elevation + (height - freight.elevation) / remaining);
        this.instruction = 'Watch the freight!';
        this.progress = 'Delivered 0 / 1';
        if (age < 140) {
            return false;
        }
        this.progress = 'Delivered 1 / 1';
        freight.lit = true;
        return true;
    }
    private wake(players: readonly Participant[], [song, sun, giant]: PlayObject[]) {
        if (!this.progress) {
            this.instruction = 'Choose ' + song.item.name + ' or ' + sun.item.name + '.';
            if (players.some((p) => near(p, song))) {
                this.progress = 'Song';
                song.lit = true;
            }
            else if (players.some((p) => near(p, sun))) {
                this.progress = 'Sunrise';
                sun.lit = true;
            }
            return false;
        }
        this.instruction = 'Take ' + this.progress + ' to ' + giant.item.name + '.';
        if (!players.some((p) => near(p, giant))) {
            return false;
        }
        giant.lit = true;
        giant.altitude += .4;
        this.instruction = this.game.objectives[this.progress === 'Song' ? 0 : 1].dialogue || 'The mountain wakes!';
        return true;
    }
    private guide(players: readonly Participant[], markers: PlayObject[]) {
        const actor = markers[0];
        const next = markers[this.arrived.size];
        this.instruction = 'Guide the firefly · reach ' + next.item.name;
        if (players.some((p) => near(p, next))) {
            this.arrived.add(next.item.id);
            next.lit = true;
        }
        this.progress = 'Glow ' + this.arrived.size + ' / 3';
        if (this.arrived.size > 1) {
            const perch = markers[this.arrived.size - 1];
            move(actor, perch.box, perch.deck + .15);
        }
        return this.arrived.size === 3;
    }
    private travel(frame: GameSession.Tick, home: PlayObject, lift: PlayObject | undefined) {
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
        const village = this.game.outcome === 'The Floating Village';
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
