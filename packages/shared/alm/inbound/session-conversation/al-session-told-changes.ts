import { LatestRepository } from '../../../cache/LatestRepository.ts';

/** The newest change a lane was told of a track's record, and when, by the lane's count of changes told. */
interface ALSessionToldChange {
    readonly commitNumber: number;
    readonly toldAt: number;
}

/**
 * Which change of each track's record a lane was told last (`ALSessionConversationChange.commitNumber`), so an older one
 * told late is refused, and a read or list started at a count leaves a track told of since then alone.
 */
export class ALSessionToldChanges {
    private readonly told = new LatestRepository<string, ALSessionToldChange>();
    private count = 0;

    /** The count of changes told so far: a read started now compares against it. */
    getCount(): number {
        return this.count;
    }

    /** Whether `commitNumber` is newer than every change told of the track: if so, it is told now. */
    tellNewer(trackKey: string, commitNumber: number): boolean {
        const told = this.told.read(trackKey);
        if (told !== undefined && told.commitNumber >= commitNumber) {
            return false;
        }
        this.count += 1;
        this.told.set(trackKey, { commitNumber, toldAt: this.count });
        return true;
    }

    wasToldSince(trackKey: string, count: number): boolean {
        return (this.told.read(trackKey)?.toldAt ?? Number.NEGATIVE_INFINITY) > count;
    }

    getTrackKeys(): readonly string[] {
        return [...this.told.entriesView()].map(([trackKey]) => trackKey);
    }

    /** A list read after it dropped the track: a change of it told later is new again. */
    forget(trackKey: string): void {
        this.told.delete(trackKey);
    }
}
