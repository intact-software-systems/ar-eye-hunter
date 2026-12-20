import { resolveDrawingSide } from './block-projections.ts';

interface ViewOptionsProps {
    readonly views: readonly string[];
    readonly forward: number | undefined;
}

export function ViewOptions({ views, forward }: ViewOptionsProps) {
    const drawingSide = forward === undefined ? undefined : resolveDrawingSide(forward);
    return views.map((view) => (
        <option key={view} value={view} data-drawing-side={view === drawingSide}>
            {view === drawingSide ? view + ' · Drawing side' : view}
        </option>
    ));
}
