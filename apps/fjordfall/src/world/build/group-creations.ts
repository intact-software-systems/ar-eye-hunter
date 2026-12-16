import type { FjordWorld } from '../fjord-world.ts';
import type { StudioView } from '../studio-view.ts';

export function groupCreations(view: StudioView, ids: readonly string[], anchor: string) {
    const { world, mode, pending } = view;
    const selected = new Set(ids);
    const members = world.objects.filter((item) => selected.has(item.id));
    if (
        mode !== 'Build' || pending || !selected.has(anchor) || members.length < 2 || members.length !== ids.length
    ) {
        return { issue: 'Select at least two creations and choose one as the anchor.' };
    }
    const groups = new Set(members.map((item) => item.group));
    if (world.objects.some((item) => item.group && groups.has(item.group) && !selected.has(item.id))) {
        return { issue: 'Select the entire group or ungroup it first.' };
    }
    const objects = world.objects.map((item) => selected.has(item.id) ? { ...item, group: anchor } : item);

    return { world: { ...world, objects } };
}

export function ungroupCreations(world: FjordWorld, anchor: string) {
    const objects = world.objects.map((item) => {
        if (item.group !== anchor) {
            return item;
        }
        const { group, ...rest } = item;
        return rest;
    });

    return { ...world, objects };
}
