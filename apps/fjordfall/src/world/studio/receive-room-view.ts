import { jsonEquals } from '@shared/repository/state-utils.ts';
import type { RoomChange } from '../../multiplayer/publication/room-edits.ts';
import { moveSource } from '../collection.ts';
import { computePlacementPreview, editView, type StudioView } from '../studio-view.ts';

export function receiveRoomView(view: StudioView, change: RoomChange): Partial<StudioView> {
    const reset = change.resetHistory ? { dragBrush: undefined } : {};
    if (!change.world) {
        return reset;
    }
    // A matching acknowledgement updates only the badge. A different accepted order must reach the editor.
    if (
        !change.resetHistory && change.playing === undefined && !change.notice && jsonEquals(view.world, change.world)
    ) {
        return {};
    }
    const next = {
        ...editView(view, change.world),
        ...reset,
        ...(view.testing ? { testing: undefined, mode: 'Build' as const } : {}),
        notice: change.notice ?? (view.testing ? 'World changed. Try again.' : '')
    };
    if (change.playing !== undefined) {
        return { ...next, mode: change.playing ? 'Play' : 'Build', tool: 'Orbit' };
    }
    if (view.testing?.candidate) {
        // The private draft isn't in the shared world's selection list.
        return { ...next, mode: 'Create', selected: view.testing.source };
    }
    if (!view.pending) {
        return next;
    }
    const { pending, placement } = view;
    const world = change.world;
    if (placement === 'move') {
        const source = moveSource(view.world, pending);
        const current = moveSource(world, pending);
        if (!current.length || !jsonEquals(source, current)) {
            return {
                ...next,
                tool: 'Orbit',
                notice: change.notice || 'The creation changed or was removed. Choose a creation to move again.'
            };
        }
    }
    if (placement === 'new' && !jsonEquals(view.world.sketch, world.sketch)) {
        return {
            ...next,
            tool: 'Orbit',
            notice: change.notice || 'The shared drawing changed. Open Draw and try Make 3D again.'
        };
    }
    const preview = computePlacementPreview(world, placement, { pending, companions: view.companions, shared: true });
    return { ...next, ...preview, tool: preview.pending ? 'Move' : 'Orbit', notice: change.notice || preview.notice };
}
