import type { Point } from '../creature/clay.ts';
import { Creation } from '../living-clay/creation.ts';
import { Shore, type Spot } from './shore.ts';
import { Sketchbook } from './sketch/sketchbook.ts';
import { atJetty, jetty, walk } from './walk.ts';

import { validRecord, type SavedOuting } from './saved-outing.ts';

export class Outing {
    readonly sketchbook = new Sketchbook();
    sheets = false;
    shore?: Shore;
    friend?: Creation;
    islandPreview?: Shore;
    clayPreview?: Creation;
    pencil = false;
    book = false;
    position = jetty;
    private departure = jetty;
    private path: Spot[] = [];
    private islandAt = -1;
    private wakeAt = -1;
    get awake() {
        return this.wakeAt >= 0;
    }
    get moving() {
        return this.path.length > 0;
    }
    get onIsland() {
        return !!this.shore?.contains(this.position);
    }
    get record(): SavedOuting {
        return {
            version: 1,
            book: this.sketchbook.record,
            shore: this.shore?.rim ?? null,
            position: this.moving ? this.departure : this.position,
            friend: this.friend?.record ?? null,
            awake: this.awake,
            wakeAt: this.wakeAt,
            islandAt: this.islandAt
        };
    }
    static restore(save: SavedOuting) {
        if (!validRecord(save)) {
            return;
        }
        const game = new Outing();
        if (!game.sketchbook.restore(save.book)) {
            return;
        }
        if (save.shore !== null) {
            game.shore = Shore.draw(save.shore);
            if (!game.shore) {
                return;
            }
        }
        if (save.friend !== null) {
            game.friend = Creation.restore(save.friend);
            if (!game.friend) {
                return;
            }
        }
        game.wakeAt = save.wakeAt;

        if (save.islandAt > game.friendSteps) {
            return;
        }
        game.islandAt = save.islandAt;
        const { x, z } = save.position;
        game.position = { x, z };
        if (!game.onIsland && !atJetty(game.position)) {
            return;
        }
        return game;
    }
    intent(hit: boolean) {
        if (!this.pencil && !this.book) {
            return hit ? 'greet' : 'walk';
        }
        if (this.friend && (hit || this.book || this.onIsland)) {
            return hit ? 'shape' : 'turn';
        }
        if (this.book || this.onIsland && !this.friend) {
            return 'draw';
        }
        return this.shore ? 'wait' : 'island';
    }
    outline(points: Spot[]) {
        this.islandPreview = Shore.draw(points);
        return !!this.islandPreview;
    }
    preview(points: Point[]) {
        this.clayPreview = Creation.draw(points) ?? Creation.draw(points, true);
        return !!this.clayPreview;
    }
    cancel() {
        this.islandPreview = undefined;
        this.clayPreview = undefined;
    }
    private get friendSteps() {
        return this.friend ? 1 + this.friend.record.edits.length + Number(this.awake) : 0;
    }
    keep() {
        if (this.islandPreview) {
            this.islandAt = this.friendSteps;
            this.shore = this.islandPreview;
            this.pencil = false;
        }
        if (this.clayPreview) {
            this.friend = this.clayPreview;
        }
        this.cancel();
    }
    wake() {
        if (!this.friend) {
            return;
        }
        if (!this.awake) {
            this.wakeAt = this.friend.record.edits.length;
        }
        this.pencil = false;
        this.book = false;
    }
    get canUndo() {
        return this.islandAt === this.friendSteps ? !this.book : !!this.friend;
    }
    undo() {
        if (this.moving) {
            return;
        }
        if (this.islandPreview || this.clayPreview) {
            this.cancel();
            return;
        }
        if (!this.canUndo) {
            return;
        }
        if (this.islandAt === this.friendSteps) {
            this.position = jetty;
            this.shore = undefined;
            this.islandAt = -1;
            this.pencil = true;
            return;
        }
        const friend = this.friend!;
        const count = friend.record.edits.length;
        if (count === this.wakeAt) {
            this.wakeAt = -1;
        }
        else if (count === 0) {
            this.friend = undefined;
        }
        else if (!friend.undo()) {
            const drawing = friend.record;
            drawing.edits.pop();
            this.friend = Creation.restore(drawing) ?? friend;
        }
    }
    travel(target: Spot) {
        if (!this.shore || this.moving || this.pencil || this.book) {
            return false;
        }
        this.departure = this.position;
        this.path = walk(this.shore, this.position, target);
        return this.moving;
    }
    step(dt: number) {
        let left = dt * 3.3;
        while (this.path.length && left > 0) {
            const p = this.path[0];
            const x = p.x - this.position.x, z = p.z - this.position.z;
            const d = Math.hypot(x, z);
            if (d > left) {
                this.position = { x: this.position.x + x * left / d, z: this.position.z + z * left / d };
                break;
            }
            this.position = p;
            this.path.shift();
            left -= d;
        }
    }
}
