import type { FjordWorld, WorldObject } from '../fjord-world.ts';
import { fliesOverWater } from '../geometry/placement-bounds.ts';
import { withPlacement } from '../history/build-workspace.ts';
import { findSpot } from '../release/find-spot.ts';
import { fitsRevisionPreview } from '../storage/workspace-size.ts';
import { computePlacementPreview } from '../studio-view.ts';
import type { StudioSession } from '../studio/studio-session.ts';
import { place } from './confirm-placement.ts';
import { requiredResidentSurface } from './resident-surface.ts';

interface RevisionAction {
    readonly destination: 'Air' | 'Water' | 'Land' | undefined;
    readonly label: string;
    readonly requiresUngroup: boolean;
}

interface RevisionSite {
    readonly world: FjordWorld;
    readonly editing: WorldObject;
    readonly pending: WorldObject;
    readonly home?: ReturnType<typeof computePlacementPreview>;
}

export function revisionAction(
    world: FjordWorld,
    editing: WorldObject | undefined,
    draft: WorldObject
): RevisionAction {
    const surface = editing && !world.game
        ? revisionSurface({ world, editing, pending: withPlacement(draft, editing) })
        : undefined;
    const requiresUngroup = !!surface && !!draft.group;
    const destination = requiresUngroup ? undefined : surface;
    return {
        destination,
        label: destination ? 'Choose ' + destination.toLowerCase() : 'Apply changes',
        requiresUngroup
    };
}

function revisionSurface({ world, editing, pending, home }: RevisionSite) {
    const takingFlight = !world.game && fliesOverWater(pending) && !fliesOverWater(editing);
    const surface = takingFlight ? 'Air' : requiredResidentSurface(editing, pending);
    if (!surface) {
        return;
    }
    const preview = home ?? computePlacementPreview(world, 'move', { pending });
    return preview.invalid ? surface : undefined;
}

function suggestHome(world: FjordWorld, item: WorldObject, surface: 'Land' | 'Water' | 'Air') {
    const pending = { ...item, height: 0 };
    if (surface === 'Air') {
        const above = findSpot(world, { pending, exact: true }, surface);
        return typeof above === 'string' ? findSpot(world, { pending }, surface) : above;
    }
    if (surface === 'Water') {
        return findSpot(world, { pending }, surface);
    }
    // Prefer a clear camera view behind the walker, then just a runway, then any legal bank.
    for (const [clearAhead, clearBehind] of [[6, 1.5], [6, 0], [0, 0]]) {
        for (const ground of ['Land', 'Road'] as const) {
            const spot = findSpot(world, { pending, clearAhead, clearBehind }, ground);
            if (typeof spot !== 'string') {
                return spot;
            }
        }
    }
}

export function placeRevision(session: StudioSession, item: WorldObject, intent: 'copy' | 'move' | 'return') {
    if (session.room?.offline || session.view.busy || session.tabs.submittedDraft) {
        session.message('Wait for the connection before placing your changes.');
        return;
    }
    const { world, editing } = session.view;
    const placement = intent === 'copy' ? 'copy' : 'move';
    const home = computePlacementPreview(world, placement, {
        pending: item,
        shared: !!session.room
    });
    const inPlace = intent === 'move' && !home.invalid;
    const surface = editing && !session.room && intent === 'move'
        ? revisionSurface({ world, editing, pending: item, home })
        : undefined;
    if (surface && item.group) {
        session.message('Ungroup before moving this creation to ' + surface.toLowerCase() + '.');
        return;
    }
    const spot = surface && suggestHome(world, item, surface);
    const preview = spot && typeof spot !== 'string'
        ? computePlacementPreview(world, placement, { pending: withPlacement(item, spot) })
        : home;
    if (!preview.pending) {
        session.publish(preview);
        return;
    }
    const revision = { placement, selected: placement === 'move' ? item.id : '', pending: preview.pending } as const;
    const draft = intent === 'return' ? { draft: item } : {};
    if (
        !session.room && !inPlace &&
        !fitsRevisionPreview({ ...session.tabs.snapshot(session.view), ...draft }, world.id, revision)
    ) {
        session.message('The placement preview would exceed 4 MiB. Undo an edit or clear some face finishes.');
        return;
    }
    if (intent === 'return') {
        session.tabs.recordCreation(session.view);
    }
    session.publish({
        ...session.tabs.open('Build', session.view),
        ...draft,
        ...preview,
        ...revision,
        tool: 'Move',
        partTool: undefined
    }, inPlace ? 'transient' : 'save');
    if (inPlace) {
        place(session);
    }
}
