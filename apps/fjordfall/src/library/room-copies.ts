import type { RoomSession } from '../multiplayer/room-session.ts';
import type { FjordWorld } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';

export class RoomCopies {
    readonly worlds: FjordWorld[] = [];
    private saved?: number;
    private failed?: number;
    pending?: Promise<void>;
    get notice() {
        if (this.failed !== undefined) {
            return 'Could not save version ' + this.failed + '. Check storage and retry or export a file.';
        }
        return this.saved === undefined ? '' : 'Version ' + this.saved + ' saved locally.';
    }
    status(revision: number) {
        if (this.pending) {
            return 'Saving';
        }
        if (this.saved === revision) {
            return 'Saved';
        }
        return this.failed === undefined ? 'Available' : 'Retry';
    }
    save({ world, revision }: RoomSession['head'], { library, nextId }: Studio.Dependencies) {
        if (this.pending || this.saved === revision) {
            return this.pending;
        }
        const name = Array.from('Room copy ' + revision + ' · ' + world.name).slice(0, 48).join('');
        const objects = world.objects.map(({ libraryVersion, ...item }) => item);
        const copy = { ...world, objects, name, id: nextId() };
        this.pending = library.openWorld(copy).then((saved) => {
            this.pending = undefined;
            if (saved) {
                this.worlds.push(saved);
                this.saved = revision;
                this.failed = undefined;
            }
            else {
                this.failed = revision;
            }
        });
        return this.pending;
    }
}
