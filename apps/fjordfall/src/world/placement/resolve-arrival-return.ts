import type { StudioView } from '../studio-view.ts';

export function resolveArrivalReturn(view: StudioView, change: Partial<StudioView>, placementChanged: boolean) {
    const resident = view.arrivalReturn;
    if (!resident || change.world || 'editing' in change) {
        return;
    }
    if (view.editing === resident) {
        // A trial or placement belongs to the edit. Leaving it for ordinary Build, Draw or Play parks the draft.
        if (!change.mode || change.mode === 'Create' || change.testing?.candidate || change.pending) {
            return resident;
        }
        return;
    }
    if (!change.mode && change.selected === undefined && !placementChanged && !change.testing) {
        return resident;
    }
}
