import type { Studio } from '../../world/studio.ts';
import type { LibraryVersion } from '../library-version.ts';

export function computeNextWorld(head: LibraryVersion, studio: Studio) {
    const { world, mode, draftSource } = studio.snapshot();
    const selection = studio.selection;
    return head.kind === 'Collection'
        ? (selection?.group
            ? { ...head.world, objects: world.objects.filter((object) => object.group === selection.group) }
            : undefined)
        : head.kind === 'Draft'
        ? (selection && mode === 'Create' && draftSource
            ? { ...head.world, name: selection.name, sketch: draftSource, objects: [selection] }
            : undefined)
        : head.kind === 'Creation'
        ? (selection ? { ...head.world, name: selection.name, objects: [selection] } : undefined)
        : world;
}
