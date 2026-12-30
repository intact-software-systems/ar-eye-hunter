import type { Participant } from '../../play/participant.ts';
import type { PlayObject } from '../../play/play-object.ts';
import type { GameDefinition } from '../game-definition.ts';
import type { GameSession } from '../session/game-session.ts';
import { move, near } from './adventure-movement.ts';
import { EscortJourney } from './escort-journey.ts';

export class AdventureRun {
    private readonly arrived = new Set<string>();

    private readonly escort = new EscortJourney();
    messageFor(player: Participant) {
        return this.escort.messageFor(player, this.instruction);
    }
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

        const complete = this.escort.advance(frame, [first, second, home], this.game.outcome);
        this.instruction = this.escort.instruction;
        this.progress = this.escort.progress;
        return complete;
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
        const height = target.deck;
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
}
