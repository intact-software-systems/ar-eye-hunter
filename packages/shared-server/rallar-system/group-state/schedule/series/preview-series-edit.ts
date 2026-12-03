import type { SeriesView, SeriesEdit } from '@shared/api/group-sessions/group-session-series.ts';
import { computeSha256CanonicalJson } from '../../../protocol/compute-sha256-canonical-json.ts';
import type { GroupStateRepository } from '../../persistence/group-state-repository.ts';
import { planSeriesEdit } from './plan-session-series.ts';

interface PreviewSeriesEditInput {
    readonly groups: GroupStateRepository;
    readonly view: SeriesView;
    readonly edit: SeriesEdit;
    readonly now: number;
}

export async function previewSeriesEdit({ groups, view, edit, now }: PreviewSeriesEditInput) {
    const bookings = new Map<number, number>();
    const revisions = new Map<number, number>();
    for (const date of view.occurrences) {
        if (date.ordinal < edit.ordinal || (edit.scope === 'date' && date.ordinal !== edit.ordinal)) continue;
        const row = await groups.findSessionReservationsEntry(date.roomRef);
        if (!row) continue;
        bookings.set(date.ordinal, row.value.principalIds.length + (row.value.waitlist?.filter(waiter => waiter.state !== 'expired').length ?? 0));
        revisions.set(date.ordinal, row.entry.revision);
    }
    const plan = planSeriesEdit({ series: view, edit, bookings, now });
    // Crossing lobby opening can only protect a date. The current attempt applies the remaining approved edits.
    const previewId = computeSha256CanonicalJson({ series: view.occurrences[0]!.roomRef, revision: view.revision, edit, revisions: [...revisions] });
    return { ...plan, previewId, revisions };
}
