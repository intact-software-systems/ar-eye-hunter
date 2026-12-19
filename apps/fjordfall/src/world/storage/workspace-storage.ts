import { jsonEquals } from '@shared/repository/state-utils.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import { type FjordWorld } from '../fjord-world.ts';
import type { WorldLibrary } from '../world-library.ts';
import { fitDrawingHistory } from './workspace-size.ts';
import { validWorkspace, type WorkspaceSlot, type WorkspaceState } from './workspace-slot.ts';

export class WorkspaceStorage {
    private readonly runs: KeyedSerialRuns<string>;
    private readonly dependencies: WorldLibrary.Dependencies;
    private readonly savedAt: ReadonlyMap<string, number>;
    private readonly workspaces = new Map<string, { slot: WorkspaceSlot | undefined; writable: boolean; }>();
    constructor(
        dependencies: WorldLibrary.Dependencies,
        runs: KeyedSerialRuns<string>,
        savedAt: ReadonlyMap<string, number>
    ) {
        this.dependencies = dependencies;
        this.runs = runs;
        this.savedAt = savedAt;
    }
    async readWorkspace(world: FjordWorld): Promise<{ state?: WorkspaceState; draftNotice: string; }> {
        const open = this.dependencies.openWorkspaces;
        if (!open) {
            return { draftNotice: '' };
        }
        return this.runs.run('slots', async () => {
            this.workspaces.delete(world.id);
            try {
                const store = await open();
                try {
                    const slot = await store.get(world.id);
                    const savedAt = this.savedAt.get(world.id);
                    const valid = slot === undefined || validWorkspace(slot, world);
                    if (valid && (!slot || slot.savedAt === savedAt)) {
                        this.workspaces.set(world.id, { slot, writable: true });
                        return { state: slot, draftNotice: '' };
                    }
                    if (
                        valid && slot?.draft && savedAt !== undefined && slot.savedAt < savedAt &&
                        jsonEquals(slot.draftSource, world.sketch)
                    ) {
                        this.workspaces.set(world.id, { slot, writable: true });
                        const { drawingHistory, ...recovered } = slot;
                        return {
                            state: {
                                ...recovered,
                                mode: 'Create' as const,
                                selected: '',
                                buildInk: 3,
                                buildTool: 'Orbit' as const,
                                pending: null,
                                placement: 'new' as const
                            },
                            draftNotice: 'Recovered your last saved draft. Check your edits and place it again.'
                        };
                    }
                    // Keep the observed value for cross-tab comparisons, but never replace an unreadable workspace.
                    this.workspaces.set(world.id, { slot, writable: false });
                    return { draftNotice: 'Invalid or outdated workspace. The saved draft was left untouched.' };
                }
                finally {
                    await store.close();
                }
            }
            catch {
                return { draftNotice: 'Could not read the saved workspace.' };
            }
        });
    }
    saveWorkspace(world: FjordWorld, state: WorkspaceState) {
        if (!this.workspaces.get(world.id)?.writable) {
            return;
        }
        return this.runs.run('slots', async () => {
            try {
                return await this.dependencies.exclusive(() => this.writeWorkspace(world, state));
            }
            catch {
                return 'Could not save your workspace. Check available storage.';
            }
        });
    }
    private async writeWorkspace(world: FjordWorld, state: WorkspaceState) {
        const open = this.dependencies.openWorkspaces;
        if (!open) {
            return '';
        }
        const savedAt = this.savedAt.get(world.id);
        const previous = this.workspaces.get(world.id)?.slot;
        const conflict = 'The workspace changed in another tab. Reload before editing.';
        const worlds = await this.dependencies.open('lazy');
        try {
            const current = await worlds.get(world.id);
            if (savedAt === undefined || current?.savedAt !== savedAt || !jsonEquals(world, current.world)) {
                return conflict;
            }
        }
        finally {
            await worlds.close();
        }
        const store = await open();
        try {
            if (!jsonEquals(previous, await store.get(world.id))) {
                return conflict;
            }
            let slot = fitDrawingHistory({
                ...state,
                version: 1,
                worldId: world.id,
                savedAt,
                revision: (previous?.revision ?? 0) + 1
            });
            if (!validWorkspace(slot, world)) {
                return 'Could not save this workspace. Check the draft and its size.';
            }
            try {
                await store.set(world.id, slot);
            }
            catch (error) {
                if (!slot.drawingHistory || !(error instanceof Error) || error.name !== 'QuotaExceededError') {
                    throw error;
                }
                const { drawingHistory, ...draft } = slot;
                slot = draft;
                await store.set(world.id, slot);
            }
            this.workspaces.set(world.id, { slot, writable: true });
            return '';
        }
        finally {
            await store.close();
        }
    }
    async workspaceChanged(id: string) {
        if (!this.dependencies.openWorkspaces) {
            return false;
        }
        const store = await this.dependencies.openWorkspaces();
        try {
            return !jsonEquals(this.workspaces.get(id)?.slot, await store.get(id));
        }
        finally {
            await store.close();
        }
    }
}
