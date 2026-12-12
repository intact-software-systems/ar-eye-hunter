import type { RoomChange } from '../multiplayer/room-edits.ts';
import type { RuleAction } from '../rules/object-rule.ts';
import type { FjordWorld, PlacementKind, WorldObject } from './fjord-world.ts';
import type { WorldLibrary } from './world-library.ts';

export type StudioMode = 'Draw' | 'Build' | 'Play';
export type BuildTool = 'Orbit' | 'Add' | 'Remove' | 'Paint' | 'Move';
export interface StudioView {
    readonly world: FjordWorld;
    readonly worlds: readonly FjordWorld[];
    readonly target: { action: RuleAction; candidate: string; } | undefined;
    readonly selected: string;
    readonly mode: StudioMode;
    readonly tool: BuildTool;
    readonly ink: number;
    readonly notice: string;
    readonly status: WorldLibrary.Status;
    readonly busy: boolean;
    readonly placement: PlacementKind;
    readonly pending: WorldObject | undefined;
    readonly invalid: string;
}

export function openStudioView(world: FjordWorld, playing = false): StudioView {
    return {
        world,
        worlds: [],
        target: undefined,
        selected: '',
        mode: playing ? 'Play' : world.objects.length ? 'Build' : 'Draw',
        tool: 'Orbit',
        ink: 3,
        notice: '',
        status: 'Saved',
        busy: false,
        placement: 'new',
        pending: undefined,
        invalid: ''
    };
}
export function editView(view: StudioView, world: FjordWorld): Partial<StudioView> {
    const selected = world.objects.some((item) => item.id === view.selected) ? view.selected : '';
    return { world, selected, notice: '', pending: undefined, invalid: '' };
}
export function receiveRoomView(view: StudioView, change: RoomChange): Partial<StudioView> {
    // An acknowledgement updates the revision badge. Keep any gesture or placement started since sending.
    if (!change.resetHistory && change.playing === undefined && !change.notice) {
        return {};
    }
    const mode = change.playing === undefined ? view.mode : change.playing ? 'Play' : 'Build';
    return { ...editView(view, change.world), mode, notice: change.notice ?? '' };
}
export function updateStudioView(view: StudioView, change: Partial<StudioView>) {
    const clearTarget = change.world || change.mode || change.tool || change.selected !== undefined;
    return { ...view, target: clearTarget ? undefined : view.target, ...change };
}
