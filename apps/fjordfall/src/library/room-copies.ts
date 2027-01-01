import type { FjordWorld } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';

export class RoomCopies {
    readonly worlds: FjordWorld[] = [];
    private saved?: { readonly world: FjordWorld; readonly revision: number; };
    private failed?: number;
    pending?: Promise<void>;
    get notice() {
        if (this.failed !== undefined) {
            return 'Could not save version ' + this.failed + '. Check storage and retry or export a file.';
        }
        return this.saved === undefined ? '' : 'Version ' + this.saved.revision + ' saved locally.';
    }
    status(world: FjordWorld) {
        if (this.pending) {
            return 'Saving';
        }
        if (this.saved?.world === world) {
            return 'Saved';
        }
        return this.failed === undefined ? 'Available' : 'Retry';
    }
    /** Keeps what the player sees: the room's `revision` and what of their own is not confirmed yet. */
    save(world: FjordWorld, revision: number, { library, nextId }: Studio.Dependencies) {
        if (this.pending || this.saved?.world === world) {
            return this.pending;
        }
        const name = Array.from('Room copy ' + revision + ' · ' + world.name).slice(0, 48).join('');
        const objects = world.objects.map(({ libraryVersion, ...item }) => item);
        const copy = { ...world, objects, name, id: nextId() };
        this.pending = library.openWorld(copy).then((saved) => {
            this.pending = undefined;
            if (saved) {
                this.worlds.push(saved);
                this.saved = { world, revision };
                this.failed = undefined;
            }
            else {
                this.failed = revision;
            }
        });
        return this.pending;
    }
}
