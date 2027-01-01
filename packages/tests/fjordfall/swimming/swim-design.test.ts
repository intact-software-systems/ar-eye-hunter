import {
    expect,
    it,
    vi
} from 'vitest';

import { Either } from '@shared/resilience/Either.ts';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { libraryBackup, readBackup } from '../../../../apps/fjordfall/src/library/backup/library-backup.ts';
import { CloudLibrary } from '../../../../apps/fjordfall/src/library/cloud-library.ts';
import {
    isVersion,
    readVersionFile,
    type LibraryVersion
} from '../../../../apps/fjordfall/src/library/library-version.ts';
import { copyWorld } from '../../../../apps/fjordfall/src/library/placement/copy-world.ts';
import { previewUpdates } from '../../../../apps/fjordfall/src/library/placement/preview-updates.ts';
import { sealCopy } from '../../../../apps/fjordfall/src/library/private-copy.ts';
import { isWorkingDraft } from '../../../../apps/fjordfall/src/library/working-drafts.ts';
import { enterRoom } from '../../../../apps/fjordfall/src/multiplayer/enter-room.ts';
import { HostPermissions } from '../../../../apps/fjordfall/src/multiplayer/host-permissions.ts';
import { packWorld, unpackWorld } from '../../../../apps/fjordfall/src/multiplayer/publication/world-packet.ts';
import { RoomDocument } from '../../../../apps/fjordfall/src/multiplayer/room-document.ts';
import { RoomLeases } from '../../../../apps/fjordfall/src/multiplayer/workshop/room-leases.ts';
import { WorkshopReviews } from '../../../../apps/fjordfall/src/multiplayer/workshop/workshop-reviews.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { compressFile } from '../../../../apps/fjordfall/src/world/storage/compressed-file.ts';
import { validWorkspace, type WorkspaceSlot } from '../../../../apps/fjordfall/src/world/storage/workspace-slot.ts';
import { openStudioView } from '../../../../apps/fjordfall/src/world/studio-view.ts';
import { Studio } from '../../../../apps/fjordfall/src/world/studio.ts';
import { Workspaces } from '../../../../apps/fjordfall/src/world/workspaces.ts';
import { readWorldFile, validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';
import { WorldLibrary } from '../../../../apps/fjordfall/src/world/world-library.ts';

const ports = vi.hoisted(() => ({ login: vi.fn(), open: vi.fn() }));
vi.mock('@shared-web/browser/rallar.ts', () => ({
    rallar: {
        auth: { login: ports.login },
        crdt: { open: ports.open },
        ws: { status: () => ({ isOpen: true }) },
        director: { status: () => ({ isFresh: true }) },
        messages: { readUsage: () => ({ own: { bytes: 0 }, limits: { maxBytes: 4_194_304 } }) }
    }
}));

const base = createWorld('bay');
const boot = {
    ...createObject(base, 'boot', { x: 0, z: 7 }),
    sketch: { ...base.sketch, depth: 1, grid: base.sketch.grid.map((_, i) => i < 2 ? 8 : 0) }
};
const fin = { asset: 'striped-fin', revision: '1', face: 4, flip: true, tint: 0x8010ff };
const heading = { version: 1, heading: 'Right' } as const;
const design = { ...heading, fin };
const swimmer = { ...boot, swimDesign: design };
const world = { ...base, objects: [swimmer] };
const plain: LibraryVersion = {
    format: 1,
    id: 'old',
    parent: '',
    folder: 'Desk',
    kind: 'Draft',
    world: { ...base, objects: [boot] }
};
const draft = { ...plain, id: 'new', world, parent: 'old' };
const wings = { asset: 'feather-wing', revision: '1', tint: 0x58afe3 };
const wheels = { asset: 'spoke-wheel', revision: '1', tint: 0xff8034 };
const travelDesign = { version: 1, wings, wheels } as const;
const vehicle = { ...boot, travelDesign };
const faceDesign = { version: 1, style: 'Lid', personality: 'Shy', face: 5, tint: 0xdf30ee, flip: true } as const;
const painted = { ...boot, faceDesign, sketch: { ...boot.sketch, faceInks: { 5: 2 } } };

const slot: WorkspaceSlot = {
    version: 1,
    savedAt: 1,
    revision: 1,
    worldId: base.id,
    mode: 'Create',
    drawInk: 1,
    drawTool: 'Pencil',
    createInk: 1,
    createTool: 'Orbit',
    buildInk: 1,
    buildTool: 'Orbit',
    draft: swimmer,
    draftSource: base.sketch,
    pending: null,
    placement: 'new',
    selected: ''
};

function file(value: object) {
    return new File([JSON.stringify(value)], 'copy.json');
}

it.each([{ version: 1, wings: undefined }, { version: 1, wheels: undefined }] as const)(
    'rejects a travel design with no defined pair before serialization (%o)',
    (invalid) => {
        const candidate = { ...base, objects: [{ ...boot, travelDesign: invalid }] };
        // @ts-expect-error A travel design must include at least one defined pair.
        expect(validateWorld(candidate)).not.toEqual([]);
    }
);

it('rejects malformed travel pairs without dropping the drawing or accepting external references', async () => {
    for (
        const invalid of [
            { version: 1 },
            { ...travelDesign, version: 2 },
            { ...travelDesign, extra: true },
            { wheels },
            { ...travelDesign, wings: { ...wings, asset: 'https://untrusted.test' } },
            { ...travelDesign, wheels: { ...wheels, revision: '' } },
            { ...travelDesign, wheels: { ...wheels, tint: 0x1000000 } },
            { ...travelDesign, wings: { ...wings, href: 'other.glb' } }
        ]
    ) {
        const item = { ...boot, travelDesign: invalid };
        const candidate = { ...base, objects: [item] };
        expect((await readWorldFile(file(candidate))).left).toBeTruthy();
        expect(isVersion({ ...draft, world: candidate })).toBe(false);
    }
});

it('repins fitted art and refuses to overwrite a local tint or drop a pair', () => {
    const placed = { ...boot, libraryVersion: plain.id };
    const target = { ...draft, world: { ...base, objects: [vehicle] } };
    const versions = [plain, target];
    const request = { world: { ...base, objects: [placed] }, versions, target, ids: [boot.id] };
    const pinned = { ...vehicle, libraryVersion: target.id };
    expect(previewUpdates(request).world?.objects).toEqual([pinned]);
    const recoloured = { ...placed, travelDesign: { ...travelDesign, wings: { ...wings, tint: 42 } } };
    expect(previewUpdates({ ...request, world: { ...base, objects: [recoloured] } }).world).toBeUndefined();
    const next = {
        ...target,
        id: 'last',
        parent: target.id,
        world: { ...base, objects: [{ ...boot, travelDesign: { version: 1, wings } as const }] }
    };
    const result = previewUpdates({
        ...request,
        world: { ...base, objects: [pinned] },
        versions: [...versions, next],
        target: next
    });
    expect(result.world).toBeUndefined();
    expect(result.issues.join(' ')).toMatch(/wheels/i);
});

it('preserves plain drawings, confirmed headings and unknown art through local files and backups', async () => {
    for (
        const item of [
            boot,
            vehicle,
            painted,
            { ...setAbility(setAbility(painted, 'Drive', true), 'Fly', true), swimDesign: design, travelDesign },
            { ...boot, travelDesign: { version: 1, wheels } as const },
            { ...boot, travelDesign: { version: 1, wings: { ...wings, revision: 'future' } } as const },
            { ...boot, swimDesign: heading },
            swimmer,
            {
                ...boot,
                swimDesign: { ...heading, fin: { ...fin, asset: 'future-fin', revision: '2' } }
            }
        ]
    ) {
        const saved = { ...base, objects: [item] };
        expect(validateWorld(saved)).toEqual([]);
        expect((await readWorldFile(file(saved))).right).toEqual(saved);
        const version = { ...plain, world: saved };
        expect((await readVersionFile(file(version))).right).toEqual(version);
        expect(isWorkingDraft({ kind: 'Autosave', origin: 'Bay', world: saved })).toBe(true);
        const backup = libraryBackup([version]);
        expect((await readBackup(new File([backup.right!], 'backup.json'))).right).toEqual([version]);
        let id = 0;
        expect(copyWorld(saved, new Map(), () => String(++id)).right?.objects).toEqual([{ ...item, id: '1' }]);
    }
});

it('requires closed, bounded designs with a solid exposed mount in every version kind and staged draft', async () => {
    const collection = {
        ...base,
        objects: [{ ...boot, group: 'boot' }, { ...swimmer, id: 'second', group: 'boot' }]
    };
    expect(isVersion({ ...draft, kind: 'Collection', world: collection })).toBe(true);
    expect(validWorkspace(slot, base)).toBe(true);
    expect(validWorkspace({ ...slot, pending: swimmer }, base)).toBe(true);
    for (
        const bad of [
            { ...design, version: 2 },
            { ...design, heading: 'Up' },
            { ...design, url: 'unexpected' },
            ...[
                { face: -1 },
                { face: 1 },
                { face: 12 },
                { face: 0.5 },
                { face: 400000 },
                { asset: 'https://example.test' },
                { revision: '../art' },
                { asset: 'a'.repeat(65) },
                { revision: '' },
                { tint: -1 },
                { tint: 0x1000000 },
                { tint: 1.2 },
                { flip: 1 },
                { url: 'unexpected' }
            ].map((change) => ({ ...heading, fin: { ...fin, ...change } })),
            { ...heading, fin: { asset: 'missing-fields' } }
        ]
    ) {
        const item = { ...boot, swimDesign: bad };
        const invalid = { ...base, objects: [item] };
        expect((await readWorldFile(file(invalid))).left).toBeTruthy();
        for (const kind of ['Creation', 'Draft', 'World']) {
            expect(isVersion({ ...draft, kind, world: invalid })).toBe(false);
        }
        const objects = [collection.objects[0], { ...item, id: 'second', group: 'boot' }];
        expect(isVersion({ ...draft, kind: 'Collection', world: { ...base, objects } })).toBe(false);
    }
    const buried = { ...boot, swimDesign: { ...heading, fin: { ...fin, face: 1 } } };
    expect(validWorkspace({ ...slot, draft: buried }, base)).toBe(false);
    expect(validWorkspace({ ...slot, pending: buried }, base)).toBe(false);
});

it('updates a pinned design and refuses a conflicting or destructive replacement before repinning', () => {
    const placed = { ...boot, libraryVersion: plain.id };
    const versions = [plain, draft];
    const request = { world: { ...base, objects: [placed] }, versions, target: draft, ids: ['boot'] };
    expect(previewUpdates(request).world?.objects).toEqual([{ ...swimmer, libraryVersion: draft.id }]);
    const edited = { ...placed, swimDesign: { ...design, heading: 'Left' } as const };
    const conflict = previewUpdates({ ...request, world: { ...base, objects: [edited] } });
    expect(conflict.world).toBeUndefined();
    expect(conflict.issues.join(' ')).toMatch(/swim|fin/i);
    for (
        const replacement of [boot, vehicle, { ...boot, travelDesign: { version: 1, wings: { ...wings, revision: 'future' } } as const }, {
            ...boot,
            swimDesign: heading
        }]
    ) {
        const target = { ...plain, id: 'last', parent: draft.id, world: { ...base, objects: [replacement] } };
        const result = previewUpdates({
            ...request,
            world: { ...base, objects: [{ ...swimmer, libraryVersion: draft.id }] },
            versions: [...versions, target],
            target
        });
        expect(result.world).toBeUndefined();
        expect(result.issues.join(' ')).toMatch(/swim|fin/i);
    }
});

async function openSavedWorld() {
    const nextId = () => 'new';
    const library = new WorldLibrary({
        nextId,
        now: () => 1,
        exclusive: (operation) => operation(),
        open: async () => ({
            get: async () => undefined,
            getAll: async () => [{ world, savedAt: 1 }],
            set: async () => {},
            close: async () => true
        })
    });
    const studio = new Studio({ library, nextId });
    await studio.files.start();
    return studio;
}

it('keeps the current drawing and library intact when importing a newer design format', async () => {
    const studio = await openSavedWorld();
    const newer = { ...world, objects: [{ ...boot, swimDesign: { ...design, version: 2 } }] };
    await studio.files.import(file(newer));
    expect(studio.snapshot().notice).toMatch(/invalid|unsupported/i);
    expect(studio.snapshot().world).toEqual(world);
    expect(studio.snapshot().worlds).toEqual([world]);
    expect((await studio.files.importVersion(file({ ...draft, world: newer }))).left).toMatch(/unsupported/i);
    expect(studio.files.libraryRevision).toBe(0);
    await studio.dispose();
});

it('blocks hosting before sign-in', async () => {
    const signIns: string[] = [];
    ports.login.mockImplementation(async ({ username }: { username: string; }) => {
        signIns.push(username);
        throw new Error('Connected');
    });
    const account = { username: '', password: '', register: false, invitationCode: '' };
    const studio = await openSavedWorld();
    const refusal = await enterRoom({
        studio,
        account,
        room: { roomId: '' },
        world: studio.snapshot().world,
        signal: new AbortController().signal
    });
    expect(refusal?.message).toMatch(/solo|swim/i);
    expect(studio.snapshot().world).toEqual(world);
    expect(studio.snapshot().busy).toBe(false);
    await studio.dispose();
    expect(signIns).toEqual([]);
});

it('admits a designed placement only in solo before it enters shared history', () => {
    const view = openStudioView(base);
    expect(new Workspaces('solo').worldIssue(view, world)).toBeUndefined();
    expect(new Workspaces('room').worldIssue(view, world)).toMatch(/solo|swim/i);
});

const roomRef = { applicationId: 'fjordfall', workspaceId: 'default', groupId: 'bay' };

function openRoomDocument(writes: object[]) {
    ports.open.mockResolvedValueOnce({
        applyLocal: async (change: object) => {
            writes.push(change);
            return Either.ofRight({ updateId: 'one' });
        },
        pendingUpdates: () => [],
        health: () => ({ pendingUpdateCount: 0 }),
        failedPendingUpdates: () => [],
        close: async () => {}
    });
    return RoomDocument.open(roomRef, 1, () => {});
}

it('rejects a design before a room write, head delivery or proposal admission, even without a fin', async () => {
    const writes: object[] = [];
    const document = await openRoomDocument(writes);
    const candidate = { ...base, objects: [{ ...boot, swimDesign: heading }] };
    expect(await document.seed(candidate)).toMatch(/solo|swim/i);
    expect(document.head).toBeUndefined();
    expect(writes).toEqual([]);
    expect(await document.seed(plain.world)).toBeUndefined();
    const data = await packWorld(candidate);
    expect(await document.propose({ base: 1, id: 'a', data }, () => true)).toMatch(/solo|swim/i);
    expect(document.head?.world).toEqual(plain.world);
    expect(writes).toHaveLength(1);
    await document.close();
});

it('returns the solo-only reason without queuing a leased boot with a swim design for review', async () => {
    const document = await openRoomDocument([]);
    try {
        expect(await document.seed(plain.world)).toBeUndefined();
        const access = new HostPermissions('host', 2, (id) => id);
        access.admit('guest', false);
        const leases = new RoomLeases({
            identity: { own: 'host', director: 'host', epoch: 1, roomRef },
            access,
            document,
            available: () => true,
            round: () => 0,
            command: async () => {},
            live: () => {},
            changed: () => {}
        });
        const granted = await leases.command('guest', {
            kind: 'lease',
            operation: 'claim',
            object: boot.id,
            base: 1,
            round: 0,
            seq: 1,
            id: 'claim',
            stamp: performance.now()
        });
        expect(granted).toBe(true);
        const reviews = new WorkshopReviews(leases, document, () => {});
        const lease = leases.snapshot()[0].token;
        const data = await packWorld(world);
        const refusal = await reviews.request('guest', { id: 'fin', lease, base: 1, data });
        expect(refusal).toMatch(/swim designs are solo only/i);
        expect(reviews.pending).toEqual([]);
    }
    finally {
        await document.close();
    }
});

it.each([painted, vehicle, { ...boot, swimDesign: heading }])('rejects solo artwork in incoming room heads', async (item) => {
    const candidate = { ...base, objects: [item] };
    const data = await packWorld(candidate);
    expect((await unpackWorld(data)).left).toMatch(/solo|swim/i);
});

it.each([draft, { ...draft, world: { ...base, objects: [painted] } }])(
    'rejects the whole mixed sync, private sharing and incoming account copies before changing either side',
    async (draft) => {
        const writes: string[] = [];
        let remote: Record<string, string> = {};
        const cloud = new CloudLibrary({
            read: async () => remote,
            append: async (_, id) => {
                writes.push(id);
                return true;
            }
        }, 'alice');
        cloud.enable();
        const compressed = await compressFile(JSON.stringify(draft));
        const sealed = await sealCopy(compressed, crypto);
        const sync = await cloud.sync([plain, draft]);
        const share = await cloud.share(draft);
        remote = { [draft.id]: compressed };
        const incoming = await cloud.sync([plain]);
        remote = { copy: sealed.ciphertext };
        const preview = await cloud.preview(sealed.code);
        expect(writes).toEqual([]);
        for (const result of [sync, share, incoming, preview]) {
            expect(result.left).toMatch(/solo|swim/i);
        }
    }
);

it('accepts only complete faces on exposed supports in files, drafts and pending placements', async () => {
    expect(validWorkspace({ ...slot, draft: painted }, base)).toBe(true);
    for (
        const change of [
            { version: 2 },
            { face: 1 },
            { face: 12 },
            { face: 5.5 },
            { style: 'Other' },
            { personality: 'Other' },
            { flip: undefined },
            { tint: 0x1000000 },
            { url: 'https://untrusted.test' }
        ]
    ) {
        const item = { ...painted, faceDesign: { ...faceDesign, ...change } };
        const invalid = { ...base, objects: [item] };
        expect((await readWorldFile(file(invalid))).left).toBeTruthy();
        expect(isVersion({ ...draft, world: invalid })).toBe(false);
    }
    const buried = { ...painted, faceDesign: { ...faceDesign, face: 1 } };
    expect(validWorkspace({ ...slot, draft: painted, pending: buried }, base)).toBe(false);
});

it('repins the face without allowing a later library update to remove it', () => {
    const target = { ...draft, world: { ...base, objects: [painted] } };
    const versions = [plain, target];
    const world = { ...base, objects: [{ ...boot, libraryVersion: plain.id }] };
    const request = { world, versions, target, ids: [boot.id] };
    const pinned = previewUpdates(request).world!;
    expect(pinned.objects).toEqual([{ ...painted, libraryVersion: target.id }]);
    const next = { ...plain, id: 'next', parent: target.id };
    expect(previewUpdates({ ...request, world: pinned, versions: [...versions, next], target: next }).world).toBeUndefined();
});

it('refuses private files with a hidden face support', async () => {
    const hidden = { id: 'eye', name: 'Eye', blocks: [0], hidden: true, locked: false, axis: 'x', pivot: 0, travel: 1, light: '#ffffff', ability: 'Manual' };
    const candidate = { ...base, objects: [{ ...painted, parts: [hidden] }] };
    expect((await readWorldFile(file(candidate))).left).toMatch(/face/i);
    expect(isVersion({ ...draft, world: candidate })).toBe(false);
});
