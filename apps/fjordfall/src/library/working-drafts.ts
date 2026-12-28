import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { FjordWorld } from '../world/fjord-world.ts';
import { isWorldShape } from '../world/geometry/is-world-shape.ts';
import { createPlacementDraft } from '../world/release-creation.ts';
import { validWorkspace, type WorkspaceSlot } from '../world/storage/workspace-slot.ts';
import type { WorldLibrary, WorldSlot } from '../world/world-library.ts';
import { isCreation, type LibraryVersion } from './library-version.ts';
import { matchesDraftCopy } from './placement/copy-world.ts';

export interface WorkingDraft {
    readonly kind: 'Autosave';
    readonly origin: string;
    readonly world: FjordWorld;
}

export interface WorkingDraftList {
    readonly drafts: readonly WorkingDraft[];
    readonly incomplete: boolean;
}

export function findDraftVersion(
    versions: readonly LibraryVersion[],
    world: FjordWorld,
    sourceVersion: string | undefined
) {
    const pinned = sourceVersion && versions.find((entry) => entry.id === sourceVersion);
    if (pinned && pinned.kind === 'Draft' && matchesDraftCopy(pinned.world, world, 'pinned')) {
        return pinned;
    }
    return versions.find((entry) => entry.kind === 'Draft' && matchesDraftCopy(entry.world, world, 'exact'));
}

export function isWorkingDraft({ world }: WorkingDraft) {
    return isWorldShape(world) && !world.objects[0]?.libraryVersion && isCreation(world, true);
}

export async function readWorkingDrafts(
    dependencies: WorldLibrary.Dependencies,
    worlds: readonly FjordWorld[],
    versions: readonly LibraryVersion[]
): Promise<WorkingDraftList> {
    const drafts: WorkingDraft[] = [];
    let incomplete = false;
    if (!dependencies.openWorkspaces || !worlds.length) {
        return { drafts, incomplete };
    }
    const store = await dependencies.open('lazy');
    try {
        const workspaces = await dependencies.openWorkspaces();
        try {
            for (const world of worlds) {
                try {
                    const slot = await workspaces.get(world.id);
                    if (!slot) {
                        continue;
                    }
                    const saved = await store.get(world.id);
                    if (!matchesWorkspace(world, saved, slot)) {
                        incomplete = true;
                        continue;
                    }
                    const draft = toWorkingDraft(slot, world.name, versions);
                    if (draft) {
                        drafts.push(draft);
                    }
                }
                catch {
                    incomplete = true;
                }
            }
        }
        finally {
            await workspaces.close();
        }
    }
    finally {
        await store.close();
    }
    return { drafts, incomplete };
}

function matchesWorkspace(world: FjordWorld, saved: WorldSlot | undefined, slot: WorkspaceSlot) {
    return !!saved && Object.keys(saved).length === 2 && saved.savedAt === slot.savedAt &&
        jsonEquals(saved.world, world) &&
        validWorkspace(slot, world);
}

function toWorkingDraft(
    slot: WorkspaceSlot,
    origin: string,
    versions: readonly LibraryVersion[]
): WorkingDraft | undefined {
    const source = slot.editing ? slot.parked : slot;
    if (!source?.draft || !source.draftSource) {
        return;
    }
    const { world } = createPlacementDraft(source.draft, source.draftSource, slot.worldId);
    const draft: WorkingDraft = { kind: 'Autosave', origin, world };
    if (isWorkingDraft(draft) && !findDraftVersion(versions, world, source.draft.libraryVersion)) {
        return draft;
    }
}
