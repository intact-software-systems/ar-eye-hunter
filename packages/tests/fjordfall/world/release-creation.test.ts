import {
    expect,
    it,
    vi
} from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { designSwimmer } from '../../../../apps/fjordfall/src/drawing/swimmer-design.ts';
import type { LibraryVersion } from '../../../../apps/fjordfall/src/library/library-version.ts';
import { previewUpdates } from '../../../../apps/fjordfall/src/library/placement/preview-updates.ts';
import { restPose } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import {
    prepareIsland,
    swimTrial
} from '../../../../apps/fjordfall/src/swimming/prepare-island.ts';
import type { FjordWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { releaseCreation } from '../../../../apps/fjordfall/src/world/release-creation.ts';
import { prepareLaunch } from '../../../../apps/fjordfall/src/world/release/launch.ts';
import type { WorkspaceSlot } from '../../../../apps/fjordfall/src/world/storage/workspace-slot.ts';
import { Studio } from '../../../../apps/fjordfall/src/world/studio.ts';
import {
    WorldLibrary,
    type WorldSlot
} from '../../../../apps/fjordfall/src/world/world-library.ts';

const openVersions = vi.hoisted(() => vi.fn());
vi.mock('@shared-web/browser/rallar.ts', () => ({ rallar: { data: { open: openVersions } } }));

function workspaceStore() {
    const workspaces = new Map<string, WorkspaceSlot>();
    const writeWorkspace = vi.fn(async (key: string, slot: WorkspaceSlot) => {
        workspaces.set(key, slot);
    });
    const openWorkspaces = async () => ({
        get: async (key: string) => workspaces.get(key),
        set: writeWorkspace,
        close: async () => true
    });
    return { workspaces, openWorkspaces, writeWorkspace };
}

async function workshop() {
    const workspace = workspaceStore();
    let id = 0;
    const nextId = () => String(++id);
    const slots = new Map<string, WorldSlot>();
    const versions = new Map<string, LibraryVersion>();
    const writeWorld = vi.fn(async (key: string, slot: WorldSlot) => {
        slots.set(key, slot);
    });
    const writeVersion = vi.fn(async (key: string, version: LibraryVersion) => {
        versions.set(key, version);
    });
    openVersions.mockResolvedValue({
        getEntries: async () => [...versions],
        set: writeVersion,
        delete: async (key: string) => versions.delete(key),
        close: async () => true
    });
    const library = new WorldLibrary({
        nextId,
        now: () => 1,
        openWorkspaces: workspace.openWorkspaces,
        exclusive: (operation) => operation(),
        open: async () => ({
            get: async (key) => slots.get(key),
            set: writeWorld,
            getAll: async () => [...slots.values()],
            close: async () => true
        })
    });
    const studio = new Studio({ library, nextId });
    await studio.files.start();
    studio.paint(createTrout());
    studio.create();
    await studio.files.save();
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    return { studio, slots, versions, writeVersion, writeWorld, ...workspace };
}

async function startAnotherDrawing(studio: Studio) {
    await studio.files.newWorld();
    studio.paint(createTrout());
    studio.create();
    await studio.files.save();
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
}

function launch(studio: Studio, destination: FjordWorld) {
    const source = studio.snapshot().draft!;
    const trial = prepareLaunch({ source, destination, kind: 'Bird', nextId: () => studio.nextId() });
    if (typeof trial === 'string' || 'issue' in trial) {
        throw Error(typeof trial === 'string' ? trial : trial.issue);
    }
    return { ...trial, source, model: source, play: true };
}

it('pins a shaped swimmer and keeps its route, local links and abilities through an explicit library update', async () => {
    const { studio, versions, slots } = await workshop();
    const drawing = studio.snapshot().world.sketch;
    studio.update({ ...setAbility(studio.selection!, 'Light up', true), libraryVersion: 'old' });
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    const source = studio.selection!;
    const model = designSwimmer(source, { rounded: true, flip: true, tail: true, fin: true, eye: true });
    const prepared = prepareIsland({ studio, item: model }, 'Archipelago');
    const { x, z } = prepared.fish!;
    const trial = swimTrial({
        prepared,
        recipe: { kind: 'Swim', personality: 'Curious', speed: 3, radius: 6, nearby: false },
        history: [],
        route: [{ x: x + 1, z, depth: .2 }]
    })!;
    expect(trial.issue).toBeUndefined();
    expect(versions.size).toBe(0);
    await releaseCreation(studio, { source, model, destination: 'Archipelago', world: trial.world, item: trial.fish, play: false });
    expect(studio.snapshot().mode).toBe('Build');
    const world = slots.get(trial.world.id)!.world;
    const [placed] = world.objects;
    expect(placed.libraryVersion).not.toBe('old');
    const original = versions.get(placed.libraryVersion!)!;
    expect(original.world.sketch).toEqual(drawing);
    expect(original.world.terrain).toBeUndefined();
    const [saved] = original.world.objects;
    expect(saved.libraryVersion).toBeUndefined();
    expect(saved.swim).toBeUndefined();
    expect(saved.sketch).toEqual(placed.sketch);
    expect(saved.parts?.map((part) => part.name)).toEqual(['Tail', 'Dorsal fin', 'Eye']);
    const local = {
        ...placed,
        rules: [{ id: 'local', trigger: 'Interact', actions: [{ kind: 'Start animation', name: placed.parts![0].id, target: 'self' }] }]
    } as const;
    expect(studio.commit({ ...world, objects: [local] })).toBe(true);
    const sketch = { ...saved.sketch, faceInks: { [saved.parts![0].pivot * 6]: 3 } };
    const updated = { ...saved, sketch, name: 'Amber' };
    const target = (await studio.files.writeVersion({ ...original, parent: original.id, world: { ...original.world, objects: [updated] } })).right!;
    const preview = previewUpdates({ world: studio.snapshot().world, versions: [...versions.values()], target, ids: [local.id] });
    expect(preview.issues).toEqual([]);
    expect(studio.commit(preview.world!)).toBe(true);
    await vi.waitFor(() => expect(studio.snapshot().status).toBe('Saved'));
    expect(slots.get(world.id)?.world.objects).toEqual([{ ...local, sketch, name: 'Amber', libraryVersion: target.id }]);
    await studio.dispose();
});

it('saves a launch once, reuses its version in a saved world and preserves undo', async () => {
    const { studio, versions, slots } = await workshop();
    const target = studio.snapshot().world;
    await startAnotherDrawing(studio);
    const first = studio.snapshot().world;
    const trial = launch(studio, first);
    await Promise.all([releaseCreation(studio, trial), releaseCreation(studio, trial)]);
    expect(studio.snapshot().mode).toBe('Play');
    expect(versions.size).toBe(1);
    const [version] = versions.values();
    expect(slots.get(first.id)?.world.objects).toEqual([{ ...trial.item, libraryVersion: version.id }]);
    expect(version.world.objects[0].abilities).toBeUndefined();
    studio.mode('Build');
    studio.history(false);
    await studio.files.save();
    expect(studio.snapshot().world.objects).toEqual([]);
    studio.mode('Create');
    expect(studio.selection).toBe(trial.source);
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    const next = launch(studio, target);
    const previous = slots.get(target.id)!;
    slots.set(target.id, { world: target, savedAt: 900 });
    await releaseCreation(studio, next);
    expect(studio.snapshot().draft).toBe(trial.source);
    expect(studio.snapshot().notice).toMatch(/changed/i);
    expect(versions.get(version.id)).toEqual(version);
    slots.set(target.id, previous);
    await releaseCreation(studio, next);
    expect(slots.get(target.id)?.world.objects).toEqual([{ ...next.item, libraryVersion: version.id }]);
    expect(versions.size).toBe(1);
    await studio.dispose();
});

it.each(['version', 'world', 'conflict'] as const)('keeps the draft and no orphan version on %s failure', async (failure) => {
    const { studio, slots, versions, writeVersion, writeWorld } = await workshop();
    const { world, draft } = studio.snapshot();
    const trial = launch(studio, world);
    const prior = slots.get(world.id)!;
    if (failure === 'version') {
        writeVersion.mockRejectedValueOnce(Error('quota'));
    }
    else if (failure === 'world') {
        writeWorld.mockRejectedValueOnce(Error('quota'));
    }
    else {
        slots.set(world.id, { ...prior, savedAt: 999 });
    }
    await releaseCreation(studio, trial);
    expect(studio.snapshot()).toMatchObject({ busy: false, world, draft, mode: 'Create' });
    expect(studio.snapshot().notice).toMatch(failure === 'conflict' ? /changed/i : /storage/i);
    expect(versions.size).toBe(0);
    expect(slots.get(world.id)?.world).toEqual(world);
    slots.set(world.id, prior);
    await releaseCreation(studio, trial);
    expect(studio.snapshot().mode).toBe('Play');
    expect(versions.size).toBe(1);
    await studio.dispose();
});

it('discards an interrupted archive when the active draft changes during storage', async () => {
    const { studio, slots, versions, writeVersion } = await workshop();
    const { world } = studio.snapshot();
    const trial = launch(studio, world);
    writeVersion.mockImplementationOnce(async (id, version) => {
        versions.set(id, version);
        studio.update({ ...trial.source, name: 'New name' });
    });
    await releaseCreation(studio, trial);
    expect(studio.snapshot()).toMatchObject({ busy: false, mode: 'Create', draft: { name: 'New name' } });
    expect(slots.get(world.id)?.world).toEqual(world);
    expect(versions.size).toBe(0);
    await studio.dispose();
});

it('keeps an unfinished placement intact when releasing in the current project', async () => {
    const { studio, versions } = await workshop();
    studio.beginPlacement('new');
    studio.placeAt({ x: 3, z: 1 });
    const pending = studio.snapshot().pending!;
    studio.mode('Create');
    await studio.files.save();
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    const { world } = studio.snapshot();
    await releaseCreation(studio, launch(studio, world));
    expect(studio.snapshot().world).toBe(world);
    expect(studio.snapshot().notice).toMatch(/placement/i);
    expect(versions.size).toBe(0);
    studio.mode('Build');
    expect(studio.snapshot().pending).toMatchObject({ id: pending.id, x: 3, z: 1 });
    await studio.dispose();
});

it('keeps an interrupted copy linked when the write commits before storage reports a failure', async () => {
    const { studio, versions, slots, writeWorld } = await workshop();
    const { world } = studio.snapshot();
    const trial = launch(studio, world);
    writeWorld.mockImplementationOnce(async (key, slot) => {
        slots.set(key, slot);
        throw Error('lost acknowledgement');
    });
    await releaseCreation(studio, trial);
    const [saved] = slots.get(world.id)!.world.objects;
    expect(versions.has(saved.libraryVersion!)).toBe(true);
    expect(studio.snapshot().world.objects).toEqual([saved]);
    expect(studio.snapshot().mode).toBe('Build');
    await studio.dispose();
});

it('does not navigate away from a newer draft while a placement commits', async () => {
    const { studio, slots, writeWorld, versions } = await workshop();
    const { world } = studio.snapshot();
    const trial = launch(studio, world);
    writeWorld.mockImplementationOnce(async (key, slot) => {
        studio.update({ ...trial.source, name: 'Still editing' });
        slots.set(key, slot);
    });
    await releaseCreation(studio, trial);
    expect(studio.snapshot()).toMatchObject({ busy: false, mode: 'Create', draft: { name: 'Still editing' } });
    expect(studio.snapshot()).toMatchObject({ notice: 'Copy saved. Your current edit is still open.', noticeKind: 'success' });
    expect(studio.snapshot().world).toEqual(slots.get(world.id)?.world);
    expect(versions.size).toBe(1);
    await studio.dispose();
});

it('stays in Build and keeps the draft recoverable when the workspace cannot be rebound', async () => {
    const { studio, workspaces, writeWorkspace, slots, versions } = await workshop();
    const { world, draft } = studio.snapshot();
    writeWorkspace.mockRejectedValue(Error('quota'));
    await releaseCreation(studio, launch(studio, world));
    expect(studio.snapshot()).toMatchObject({ busy: false, mode: 'Build', draft });
    expect(studio.snapshot().draftNotice).toMatch(/storage/);
    expect(workspaces.get(world.id)?.draft).toEqual(draft);
    expect(slots.get(world.id)?.world.objects).toHaveLength(1);
    expect(versions.size).toBe(1);
    await studio.dispose();
});

it('cleans up a version when the library reports an interrupted write after persisting it', async () => {
    const { studio, versions, writeVersion } = await workshop();
    const { world, draft } = studio.snapshot();
    const trial = launch(studio, world);
    writeVersion.mockImplementationOnce(async (id, version) => {
        versions.set(id, version);
        throw Error('interrupted');
    });
    await releaseCreation(studio, trial);
    expect(studio.snapshot()).toMatchObject({ busy: false, world, draft, mode: 'Create' });
    expect(versions.size).toBe(0);
    await releaseCreation(studio, trial);
    expect(versions.size).toBe(1);
    expect(studio.snapshot().mode).toBe('Play');
    await studio.dispose();
});

it('ignores a stale launch after a draft edit and pins the changed model to its own version', async () => {
    const { studio, versions } = await workshop();
    const { world } = studio.snapshot();
    const first = launch(studio, world);
    await releaseCreation(studio, first);
    const [original] = versions.values();
    studio.mode('Create');
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    const stale = launch(studio, studio.snapshot().world);
    studio.update({ ...first.source, name: 'New bird', libraryVersion: original.id });
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    await releaseCreation(studio, stale);
    expect(studio.snapshot().mode).toBe('Create');
    expect(studio.snapshot().world.objects).toHaveLength(1);
    await releaseCreation(studio, launch(studio, studio.snapshot().world));
    const [old, changed] = studio.snapshot().world.objects;
    expect(old.libraryVersion).toBe(original.id);
    expect(changed.libraryVersion).not.toBe(original.id);
    expect(versions.get(changed.libraryVersion!)?.world.objects[0].name).toBe('New bird');
    await studio.dispose();
});

it('closes the studio during a version write without releasing an abandoned trial', async () => {
    const { studio, slots, versions, writeVersion } = await workshop();
    const { world } = studio.snapshot();
    const writing = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    writeVersion.mockImplementationOnce(async (key, version) => {
        versions.set(key, version);
        writing.resolve();
        await finish.promise;
    });
    const saving = releaseCreation(studio, launch(studio, world));
    await writing.promise;
    const closing = studio.dispose();
    finish.resolve();
    await Promise.all([saving, closing]);
    expect(slots.get(world.id)?.world).toEqual(world);
    expect(versions.size).toBe(0);
    expect(studio.takeRelease()).toBeUndefined();
});

it('rejects a competing world edit while the released placement is committing', async () => {
    const { studio, slots, versions, writeWorld } = await workshop();
    const { world } = studio.snapshot();
    let accepted: boolean | undefined;
    writeWorld.mockImplementationOnce(async (key, slot) => {
        slots.set(key, slot);
        accepted = studio.commit({ ...world, name: 'new edit' });
    });
    await releaseCreation(studio, launch(studio, world));
    await studio.dispose();
    expect(accepted).toBe(false);
    expect(slots.get(world.id)?.world).toEqual(studio.snapshot().world);
    const [version] = versions.values();
    expect(studio.snapshot().world.objects).toMatchObject([{ libraryVersion: version.id }]);
});

it('reuses a reopened draft with fresh object, part and rule IDs until its animation link changes', async () => {
    const { studio, versions } = await workshop();
    const { world, draft } = studio.snapshot();
    const model = designSwimmer(draft!, { rounded: false, flip: false, tail: true, fin: true, eye: false });
    expect(studio.update({
        ...model,
        rules: [{ id: 'beat', trigger: 'Interact', actions: [{ kind: 'Start animation', name: 'tail', target: 'self' }] }]
    })).toBe(true);
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    await releaseCreation(studio, { ...launch(studio, world), play: false });
    const [original] = versions.values();
    await studio.files.newWorld();
    expect(studio.openDraftCopy(original, new Map())).toBe('');
    await studio.files.save();
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    const copy = studio.snapshot().draft!;
    expect(copy.id).not.toBe(model.id);
    expect(copy.rules[0].id).not.toBe('beat');
    expect(copy.parts![0].id).not.toBe('tail');
    await releaseCreation(studio, { ...launch(studio, studio.snapshot().world), play: false });
    expect(studio.snapshot().world.objects[0].libraryVersion).toBe(original.id);
    expect(versions.size).toBe(1);

    studio.mode('Create');
    expect(studio.update({
        ...copy,
        rules: [{ ...copy.rules[0], actions: [{ kind: 'Start animation', name: copy.parts![1].id, target: 'self' }] }]
    })).toBe(true);
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    await releaseCreation(studio, launch(studio, studio.snapshot().world));
    const changed = studio.snapshot().world.objects[1].libraryVersion!;
    expect(changed).not.toBe(original.id);
    expect(versions.get(changed)?.world.objects[0].rules[0].actions[0]).toMatchObject({ name: copy.parts![1].id });
    await studio.dispose();
});

it('keeps a first visit waiting until the new island can reopen with its placement selected', async () => {
    const { studio, workspaces, writeWorkspace } = await workshop();
    const { world, draft } = studio.snapshot();
    const island = prepareIsland({ studio, item: studio.selection! }, 'Archipelago').island!;
    const trial = launch(studio, island);
    const writing = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    writeWorkspace.mockImplementationOnce(async (key, slot) => {
        writing.resolve();
        await finish.promise;
        workspaces.set(key, slot);
    });

    const releasing = releaseCreation(studio, { ...trial, destination: 'Archipelago' });
    await writing.promise;
    const waiting = studio.snapshot();
    finish.resolve();
    await releasing;
    expect(waiting.mode).not.toBe('Play');
    expect(studio.snapshot().mode).toBe('Play');
    await studio.files.draftSave;
    expect(workspaces.get(island.id)).toMatchObject({
        revision: 1,
        mode: 'Build',
        selected: trial.item.id,
        draft: null,
        draftSource: null
    });
    expect(workspaces.get(world.id)?.draft).toEqual(draft);
    await studio.dispose();
});

it('can visit a saved Build selection even when storage fills after placement', async () => {
    const { studio, workspaces, writeWorkspace } = await workshop();
    const island = prepareIsland({ studio, item: studio.selection! }, 'Archipelago').island!;
    const trial = launch(studio, island);
    await releaseCreation(studio, { ...trial, destination: 'Archipelago', play: false });
    expect(studio.snapshot()).toMatchObject({ mode: 'Build', selected: trial.item.id });
    writeWorkspace.mockRejectedValueOnce(Error('quota'));

    studio.mode('Play');
    await studio.files.draftSave;
    expect(studio.snapshot()).toMatchObject({ mode: 'Play', draftSaveFailed: false, draftNotice: '' });
    expect(workspaces.get(island.id)).toMatchObject({ mode: 'Build', selected: trial.item.id, revision: 1 });
    await studio.dispose();
});

it('keeps a new island placement selected in Build for retry if its workspace cannot be saved', async () => {
    const { studio, slots, workspaces, writeWorkspace } = await workshop();
    const island = prepareIsland({ studio, item: studio.selection! }, 'Archipelago').island!;
    const trial = launch(studio, island);
    writeWorkspace.mockRejectedValueOnce(Error('quota'));

    await releaseCreation(studio, { ...trial, destination: 'Archipelago' });
    expect(studio.snapshot()).toMatchObject({ mode: 'Build', selected: trial.item.id, draftSaveFailed: true });
    expect(studio.snapshot().draftNotice).toMatch(/storage/);
    studio.retryWorkspace();
    await studio.files.draftSave;
    expect(workspaces.get(island.id)?.selected).toBe(trial.item.id);
    expect(slots.get(island.id)?.world.objects).toHaveLength(1);
    await studio.dispose();
});

it.each(['new', 'saved'] as const)('undoes and redoes a placement in the %s destination', async (destination) => {
    const { studio, slots } = await workshop();
    const { world, draft } = studio.snapshot();
    await startAnotherDrawing(studio);
    const target = destination === 'saved' ? world : prepareIsland({ studio, item: studio.selection! }, 'Archipelago').island!;
    const trial = launch(studio, target);
    await releaseCreation(studio, {
        ...trial,
        destination: destination === 'saved' ? target : 'Archipelago',
        play: false
    });
    const placed = studio.snapshot().world;
    expect(placed.objects).toHaveLength(1);
    expect(studio.canUndo).toBe(true);
    studio.history(false);
    await studio.files.save();
    expect(slots.get(target.id)?.world).toEqual(target);
    if (destination === 'saved') {
        expect(studio.snapshot().draft).toEqual(draft);
    }
    studio.history(true);
    await studio.files.save();
    expect(slots.get(target.id)?.world).toEqual(placed);
    await studio.dispose();
});

it('explains why Play was withheld after recovering a placement in a saved workspace', async () => {
    const { studio, slots, writeWorld } = await workshop();
    const { world, draft } = studio.snapshot();
    await startAnotherDrawing(studio);
    writeWorld.mockImplementationOnce(async (key, slot) => {
        slots.set(key, slot);
        throw Error('lost acknowledgement');
    });
    await releaseCreation(studio, launch(studio, world));
    expect(studio.snapshot()).toMatchObject({ draft, mode: 'Build', world: slots.get(world.id)!.world });
    expect(studio.snapshot().notice).toMatch(/recover.*placement.*Build/i);
    await studio.dispose();
});

it.each(['current', 'reopened'] as const)('reuses the %s revision when its selection carries an earlier pin', async (source) => {
    const { studio, versions } = await workshop();
    await releaseCreation(studio, { ...launch(studio, studio.snapshot().world), play: false });
    const [first] = versions.values();
    await studio.files.newWorld();
    expect(studio.openDraftCopy(first, new Map())).toBe('');
    expect(studio.update({ ...studio.selection!, name: 'Kestrel' })).toBe(true);
    await studio.files.save();
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    const selection = studio.selection!;
    const revision = (await studio.files.writeVersion({
        ...first,
        parent: first.id,
        world: { ...first.world, name: selection.name, sketch: studio.snapshot().draftSource!, objects: [selection] }
    })).right!;
    expect(revision.world.objects[0].libraryVersion).toBe(first.id);

    if (source === 'reopened') {
        await studio.files.newWorld();
        expect(studio.openDraftCopy(revision, new Map())).toBe('');
        await studio.files.save();
        await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    }
    await releaseCreation(studio, launch(studio, studio.snapshot().world));
    expect(studio.snapshot().world.objects).toMatchObject([{ name: 'Kestrel', libraryVersion: revision.id }]);
    expect(versions.size).toBe(2);
    await studio.dispose();
});

it('opens the latest autosave with fresh animation links and no version until release', async () => {
    const { studio, versions, workspaces } = await workshop();
    const source = studio.snapshot().world;
    const model = designSwimmer(studio.selection!, { rounded: false, flip: false, tail: true, fin: true, eye: false });
    expect(studio.update({
        ...model,
        rules: [{ id: 'beat', trigger: 'Interact', actions: [{ kind: 'Start animation', name: 'tail', target: 'self' }] }]
    })).toBe(true);
    const { drafts: [autosave] } = await studio.files.readWorkingDrafts([]);
    expect(autosave.world.objects[0].name).toBe('Creation 1');
    expect(studio.openDraftCopy(autosave, new Map())).toMatch(/new world/i);
    const original = structuredClone(workspaces.get(source.id));
    await studio.files.newWorld();
    expect(studio.openDraftCopy(autosave, new Map())).toBe('');
    const copy = studio.selection!;
    expect(copy.id).not.toBe(model.id);
    expect(copy.rules[0].id).not.toBe('beat');
    expect(copy.parts![0].id).not.toBe('tail');
    expect(copy.rules[0].actions[0]).toMatchObject({ name: copy.parts![0].id });
    expect(copy.libraryVersion).toBeUndefined();
    expect(studio.update({ ...copy, name: 'Minnow' })).toBe(true);
    await studio.files.save();
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    expect(versions.size).toBe(0);
    await releaseCreation(studio, { ...launch(studio, studio.snapshot().world), play: false });
    const [placed] = studio.snapshot().world.objects;
    expect(versions.get(placed.libraryVersion!)?.world.objects[0].name).toBe('Minnow');
    expect(workspaces.get(source.id)).toEqual(original);
    const { drafts } = await studio.files.readWorkingDrafts([...versions.values()]);
    expect(drafts.map((draft) => draft.world.name)).toEqual(['Creation 1']);
    studio.mode('Create');
    studio.update({ ...studio.selection!, name: 'Salmon' });
    expect((await studio.files.readWorkingDrafts([...versions.values()])).drafts.map((draft) => draft.world.name))
        .toEqual(['Salmon', 'Creation 1']);
    studio.history(false);
    expect((await studio.files.readWorkingDrafts([...versions.values()])).drafts).toEqual(drafts);
    await studio.dispose();
});

it('reuses a manually saved draft on placement and keeps its revision out of working drafts', async () => {
    const { studio, versions } = await workshop();
    const { drafts: [autosave] } = await studio.files.readWorkingDrafts([]);
    const saved = (await studio.files.writeVersion({
        format: 1,
        kind: 'Draft',
        folder: 'Favourites',
        parent: '',
        world: autosave.world
    })).right!;
    expect((await studio.files.readWorkingDrafts([...versions.values()])).drafts).toEqual([]);
    studio.beginPlacement('new');
    const transform = { x: 5, z: 3, turns: 1, height: 2, scale: .75 };
    studio.preview({ ...studio.snapshot().pending!, ...transform });
    await studio.confirmPlacement();
    const world = studio.snapshot().world;
    expect(world.objects).toMatchObject([{ ...transform, libraryVersion: saved.id }]);
    expect(versions.size).toBe(1);
    const revised = { ...saved.world.objects[0], name: 'River trout' };
    const target = (await studio.files.writeVersion({
        ...saved,
        parent: saved.id,
        world: { ...saved.world, objects: [revised] }
    })).right!;
    const preview = previewUpdates({ world, versions: [...versions.values()], target, ids: [world.objects[0].id] });
    expect(preview.issues).toEqual([]);
    expect(studio.commit(preview.world!)).toBe(true);
    expect(studio.snapshot().world.objects).toMatchObject([{ ...transform, libraryVersion: target.id, name: 'River trout' }]);
    await studio.dispose();
});

it('keeps a stale autosave card once across writers and preserves explicit saves and revisions', async () => {
    const { studio, versions } = await workshop();
    const { drafts: [autosave] } = await studio.files.readWorkingDrafts([]);
    const draft = {
        format: 1,
        kind: 'Draft',
        folder: 'My creations',
        parent: '',
        world: autosave.world
    } as const;
    const [first] = (await studio.files.saveVersion(autosave)).right!;
    const revision = (await studio.files.writeVersion({ ...draft, parent: first.id })).right!;
    const refreshed = await studio.files.saveVersion(autosave);
    expect(refreshed.right?.map((entry) => entry.id)).toEqual([first.id, revision.id]);
    expect((await studio.files.saveVersion({ ...draft, folder: 'Favorites' })).right).toHaveLength(3);
    expect(versions.size).toBe(3);
    await studio.dispose();
});

it('reports unreadable workspaces while keeping other drafts and versions available on retry', async () => {
    const { studio, workspaces } = await workshop();
    const original = studio.snapshot().world;
    await startAnotherDrawing(studio);
    const saved = (await studio.files.writeVersion({ format: 1, kind: 'World', folder: 'Worlds', parent: '', world: original })).right!;
    const get = vi.spyOn(workspaces, 'get');
    get.mockImplementationOnce(() => {
        throw Error('unavailable');
    });
    const partial = await studio.files.readWorkingDrafts([saved]);
    expect(partial.incomplete).toBe(true);
    expect(partial.drafts.map((entry) => entry.world.id)).toEqual([original.id]);
    expect((await studio.files.readVersions()).right).toEqual([saved]);
    expect((await studio.files.readWorkingDrafts([saved])).drafts).toHaveLength(2);
    await studio.dispose();
});

it('rejects opening an autosave in a world with a damaged workspace without changing either draft', async () => {
    const { studio, workspaces } = await workshop();
    await studio.files.newWorld();
    studio.ink(5);
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    const first = studio.snapshot().world;
    await startAnotherDrawing(studio);
    const [entry] = (await studio.files.readWorkingDrafts([])).drafts;
    const damaged = { ...workspaces.get(first.id)!, revision: -1 };
    workspaces.set(first.id, damaged);
    await studio.files.switchWorld(first.id);
    expect(studio.snapshot().draftNotice).toMatch(/invalid/i);
    expect(studio.openDraftCopy(entry, new Map())).toMatch(/workspace/i);
    expect(workspaces.get(first.id)).toEqual(damaged);
    await studio.dispose();
});

it.each(['Ground', 'Fly', 'Swim'] as const)('remembers %s only after placing a companion and leaves its home artwork at rest', async (companion) => {
    const { studio, writeWorld, slots } = await workshop();
    const destination = studio.snapshot().world;
    const source = studio.snapshot().draft!;
    const trial = prepareLaunch({ source, destination, kind: 'Companion', nextId: () => studio.nextId() });
    if (typeof trial === 'string' || 'issue' in trial) {
        throw Error('Expected a clear home');
    }
    const release = { ...trial, source, model: source, play: true, companion };
    writeWorld.mockRejectedValueOnce(Error('quota'));
    await releaseCreation(studio, release);
    expect(studio.snapshot().mode).toBe('Create');
    expect(studio.companion.snapshot().bond).toBeUndefined();
    await releaseCreation(studio, release);
    expect(studio.snapshot().mode).toBe('Play');
    expect(studio.companion.snapshot().bond).toEqual({
        world: destination.id,
        object: trial.item.id,
        travelling: true,
        ...(companion === 'Ground' ? {} : { movement: companion })
    });
    const home = slots.get(destination.id)!.world.objects;
    expect(home).toHaveLength(1);
    expect(home[0].sketch).toEqual(source.sketch);
    expect(home[0].abilities).toBeUndefined();
});

it('accepts one wake arrival from unchanged paper and ignores a second tap', async () => {
    const { studio, versions } = await workshop();
    studio.mode('Draw');
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    const { world, draft } = studio.snapshot();
    const trial = launch(studio, world);
    const wake = { world, draft, pose: restPose };
    await Promise.all([releaseCreation(studio, { ...trial, wake }), releaseCreation(studio, { ...trial, wake })]);
    expect(versions.size).toBe(1);
    expect(studio.snapshot().world.objects).toHaveLength(1);
    expect(studio.takeRelease()).toMatchObject({ visit: trial.item.id, wake: restPose });
    await studio.dispose();
});

it('leaves no version or placement if the wake arrival is interrupted', async () => {
    const { studio, slots, versions, writeVersion } = await workshop();
    studio.mode('Draw');
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    const { world, draft } = studio.snapshot();
    writeVersion.mockImplementationOnce(async (key, version) => {
        versions.set(key, version);
        studio.mode('Create');
    });
    await releaseCreation(studio, { ...launch(studio, world), wake: { world, draft, pose: restPose } });
    expect(studio.snapshot().mode).toBe('Create');
    expect(slots.get(world.id)?.world).toEqual(world);
    expect(versions.size).toBe(0);
    expect(studio.takeRelease()).toBeUndefined();
    await studio.dispose();
});
