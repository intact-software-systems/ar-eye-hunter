import { adjacentCell, AREA, type SceneHit } from '../../drawing/extrusion.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { RoomPointers } from './room-pointers.ts';

export class PointerVisibility {
    private readonly parts = new WeakMap<WorldObject, Map<number, { hidden: boolean; locked: boolean; }>>();
    private permissions = new WeakMap<WorldObject, Map<string, boolean>>();
    private readonly room: RoomPointers.Dependencies;
    constructor(room: RoomPointers.Dependencies) {
        this.room = room;
    }
    allowed(sender: string, hit: SceneHit) {
        const { access, identity, reviews, leases } = this.room;
        const item = this.exposed(hit);
        if (
            !item || !access.members.has(sender) || !access.canEdit(sender) ||
            (sender !== identity.director && reviews.required) ||
            leases.list.some((lease) => lease.object === hit.id || lease.owner === sender)
        ) {
            return false;
        }
        // A restricted area check measures the entire drawing. Reuse it for this immutable creation.
        let grants = this.permissions.get(item);
        if (!grants) {
            grants = new Map();
            this.permissions.set(item, grants);
        }
        if (!grants.has(sender)) {
            grants.set(sender, access.canEditObject(sender, item));
        }
        return grants.get(sender);
    }
    reset() {
        this.permissions = new WeakMap();
    }
    exposed(hit: SceneHit) {
        const item = this.room.document.head?.world.objects.find((object) => object.id === hit.id);
        if (!item || !occupied(item, hit.block)) {
            return;
        }
        let parts = this.parts.get(item);
        if (!parts) {
            parts = new Map();
            for (const part of item.parts ?? []) {
                for (const block of part.blocks) {
                    parts.set(block, part);
                }
            }
            this.parts.set(item, parts);
        }
        const part = parts.get(hit.block);
        const adjacent = adjacentCell(hit.block, hit.face);
        if (!part?.hidden && !part?.locked && (!occupied(item, adjacent) || parts.get(adjacent)?.hidden)) {
            return item;
        }
    }
}
function occupied({ sketch }: WorldObject, block: number) {
    return block >= 0 && block < sketch.depth * AREA && !!(sketch.overrides[block] ?? sketch.grid[block % AREA]);
}
