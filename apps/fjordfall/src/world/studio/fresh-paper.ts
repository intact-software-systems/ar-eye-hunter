import { requestStorageLock } from '@shared-web/browser/data/request-storage-lock.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { computeVolume, createSketch } from '../../drawing/extrusion.ts';
import type { Drawing } from '../../layers/drawing-layers.ts';
import type { FjordWorld } from '../fjord-world.ts';
import { validWorkspace, type WorkspaceSlot } from '../storage/workspace-slot.ts';
import { canSwitchWorld, openStudioView } from '../studio-view.ts';
import { Workspaces } from '../workspaces.ts';
import { inspectWorld } from '../world-file.ts';
import { mode } from './creation-mode.ts';
import type { StudioSession } from './studio-session.ts';

export interface Paper {
    readonly id: string;
    readonly sketch: Drawing;
    readonly slot: WorkspaceSlot;
}

function readable(paper: Paper, world: FjordWorld) {
    if (!paper || !paper.sketch || typeof paper.id !== 'string') {
        return false;
    }
    const candidate = { ...world, sketch: paper.sketch };
    return !!inspectWorld(candidate).world && !!paper.slot && validWorkspace(paper.slot, candidate);
}

async function papers(key: string, change?: { keep?: Paper; remove?: Paper; }) {
    return requestStorageLock('fjordfall-paper', async () => {
        const store = await rallar.data.open<Paper[]>('paper', {
            dbName: 'fjordfall-paper',
            scope: 'app',
            durability: 'write-through',
            hydrate: 'lazy',
            sync: false
        });
        try {
            const saved = (await store.get(key)) ?? [];
            if (!Array.isArray(saved)) {
                throw Error('Unreadable drawings');
            }
            if (change?.keep) {
                const paper = change.keep;
                const distinct = saved.filter((item) =>
                    !jsonEquals(item.sketch, paper.sketch) || !jsonEquals(item.slot, paper.slot)
                );
                await store.set(key, [paper, ...distinct]);
            }
            if (change?.remove) {
                await store.set(key, saved.filter((item) => item.id !== change.remove?.id));
            }
            return saved;
        }
        finally {
            await store.close();
        }
    });
}

export async function readPapers(world: FjordWorld) {
    const saved = await papers(world.id);
    return saved.filter((item) => readable(item, world));
}

function switchView(session: StudioSession, world: FjordWorld, paper?: Paper) {
    const old = session.tabs;
    const next = new Workspaces();
    next.building.past.push(...old.building.past);
    next.building.future.push(...old.building.future);
    const base = { ...openStudioView(world), mode: 'Draw' as const, portals: session.view.portals };
    const restored = paper ? next.restore(base, { ...paper.slot, portals: base.portals }) : base;
    session.tabs = next;
    session.released = undefined;
    session.publish({ ...restored, worlds: [world, ...session.view.worlds.filter((item) => item.id !== world.id)] });
    session.saveWorkspace();
}

export async function freshPaper(session: StudioSession, resume?: Paper) {
    if (session.view.draftSaving) {
        await session.files.draftSave;
    }
    const view = session.view;
    const { world } = view;
    if (
        session.room || view.testing || world.game || session.savingPlacement || !canSwitchWorld(view) ||
        view.draftNotice
    ) {
        session.message('Finish saving this world before switching drawings.');
        return false;
    }
    const state = session.tabs.snapshot(view);
    const keep = !!state.pending || !!state.draft || !!computeVolume(world.sketch).count || !!world.sketch.layers;
    if (!keep && !resume) {
        mode(session, 'Draw');
        return true;
    }
    session.publish({ busy: true }, 'transient');
    try {
        if (resume && !readable(resume, world)) {
            throw Error('Invalid drawing');
        }
        if (keep) {
            const slot: WorkspaceSlot = { ...state, version: 1, worldId: world.id, savedAt: 0, revision: 0 };
            const paper = { id: session.nextId(), sketch: world.sketch, slot };
            if (!readable(paper, world)) {
                throw Error('Invalid draft');
            }
            await papers(world.id, { keep: paper });
        }
        if (session.disposed || session.room || session.view.world !== world) {
            return false;
        }
        const target = { ...world, sketch: resume?.sketch ?? createSketch() };
        const status = await session.dependencies.library.save(target, () => {});
        if (status !== 'Saved') {
            throw Error('Unable to save');
        }
        if (session.disposed || session.room || session.view.world !== world) {
            return false;
        }
        switchView(session, target, resume);
    }
    catch {
        session.publish({ busy: false, notice: 'Could not save your drawing. Check storage and try again.' });
        return false;
    }
    if (resume && !await session.files.draftSave) {
        await papers(world.id, { remove: resume }).catch(() =>
            session.message('Your saved drawing is still on the shelf.')
        );
    }
    return true;
}
