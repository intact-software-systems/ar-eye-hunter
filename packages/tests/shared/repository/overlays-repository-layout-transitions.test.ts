import { MAX_RTC_REPLACED_LAYOUT_OVERLAP_MS, type OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { MAX_RECORDED_LAYOUT_TRANSITIONS } from '@shared/repository/compute-recorded-layout-transitions.ts';
import type { OverlayLayoutTransition } from '@shared/repository/overlay-layout-transition.ts';
import {
    configureOverlayRepositories,
    findAcceptedOverlayById,
    findPlannedOverlayById,
    readableLayoutTransitionsCache,
    reconcileAcceptedOverlayIdentity,
    removeAcceptedOverlayByGroupRef,
    removeAcceptedOverlayById,
    removeAcceptedOverlayByIdIfUnchanged,
    removePlannedOverlayByGroupRef,
    removePlannedOverlayByIdIfReachedBy,
    removePlannedOverlayByIdIfUnchanged,
    setAcceptedOverlayById,
    setCurrentAcceptedServerOverlayById,
    setPlannedOverlayById
} from '@shared/repository/overlays-repository.ts';
import { isOverlayIdentity, toOverlayLayoutIdentity } from '@shared/repository/to-overlay-layout-identity.ts';
// dprint-ignore
import {
    beforeEach,
    describe,
    expect,
    it
} from 'vitest';

const ROOM: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'group-1' };
const OTHER_ROOM: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'group-2' };
const OVERLAY_ID = toScopedOverlayId(ROOM);

let nowEpochMs: number;

describe('overlay repository layout transitions', () => {
    beforeEach(() => {
        nowEpochMs = 1_000;
        configureOverlayRepositories({
            plannedOverlays: { ttlMs: 60_000 },
            acceptedOverlays: { ttlMs: 60_000 },
            nowEpochMs: () => nowEpochMs
        });
    });

    it('a promotion through the group snapshot keeps the layout it replaced, with the instant it was replaced', () => {
        const held = overlay({ version: 1, nextHopSessionIds: ['held-peer'] });
        const planned = overlay({ version: 2, nextHopSessionIds: ['planned-peer'] });
        setAcceptedOverlayById(OVERLAY_ID, held);
        setPlannedOverlayById(OVERLAY_ID, planned);
        nowEpochMs = 5_000;

        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: toOverlayLayoutIdentity(planned) });

        const transition = readNewestTransition();
        expect(transition).toEqual({
            replaced: held,
            replacedBy: toOverlayLayoutIdentity(planned),
            replacedAtEpochMs: 5_000
        });
        expect(isOverlayIdentity(acceptedLayout(), transition!.replacedBy)).toBe(true);
    });

    it('a group snapshot that accepts a planned layout the held one does not precede records nothing', () => {
        const held = overlay({ groupRevision: 4, presenceRevision: 6, version: 7 });
        const incomparable = overlay({ groupRevision: 5, presenceRevision: 5, version: 8 });
        setAcceptedOverlayById(OVERLAY_ID, held);
        setPlannedOverlayById(OVERLAY_ID, incomparable);

        reconcileAcceptedOverlayIdentity({
            overlayId: OVERLAY_ID,
            roomRef: ROOM,
            acceptedIdentity: toOverlayLayoutIdentity(incomparable)
        });

        expect(acceptedLayout()).toEqual(incomparable);
        expect(readNewestTransition()).toBeUndefined();
    });

    it('a published accepted layout that dominates the held one keeps the held one', () => {
        const held = overlay({ version: 1, nextHopSessionIds: ['held-peer'] });
        const published = overlay({ version: 2, nextHopSessionIds: ['published-peer'] });
        setAcceptedOverlayById(OVERLAY_ID, held);
        nowEpochMs = 7_000;

        expect(setAcceptedOverlayById(OVERLAY_ID, published)).toBe('adopted');

        expect(readNewestTransition()).toEqual({
            replaced: held,
            replacedBy: toOverlayLayoutIdentity(published),
            replacedAtEpochMs: 7_000
        });
        expect(isOverlayIdentity(acceptedLayout(), readNewestTransition()!.replacedBy)).toBe(true);
    });

    it('a bootstrap layout replaced by a server layout leaves no transition', () => {
        const bootstrap = overlay({ version: 1, provenance: 'bootstrap' });
        const published = overlay({ version: 2 });
        setAcceptedOverlayById(OVERLAY_ID, bootstrap);

        expect(setAcceptedOverlayById(OVERLAY_ID, published)).toBe('server-superseded-bootstrap');
        expect(readNewestTransition()).toBeUndefined();

        removeAcceptedOverlayById(OVERLAY_ID);
        const planned = overlay({ version: 3 });
        setAcceptedOverlayById(OVERLAY_ID, bootstrap);
        setPlannedOverlayById(OVERLAY_ID, planned);
        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: toOverlayLayoutIdentity(planned) });

        expect(acceptedLayout()).toEqual(planned);
        expect(readNewestTransition()).toBeUndefined();
    });

    it('a layout of another room held in the slot leaves no transition', () => {
        const otherRoom = overlay({ version: 1, groupRef: OTHER_ROOM });
        const published = overlay({ version: 2 });
        setAcceptedOverlayById(OVERLAY_ID, otherRoom);

        expect(setAcceptedOverlayById(OVERLAY_ID, published)).toBe('adopted');
        expect(readNewestTransition()).toBeUndefined();

        const planned = overlay({ version: 3, groupRef: OTHER_ROOM });
        setPlannedOverlayById(OVERLAY_ID, planned);
        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: toOverlayLayoutIdentity(planned) });

        expect(acceptedLayout()).toEqual(planned);
        expect(readNewestTransition()).toBeUndefined();
    });

    it('an equal, dominated or incomparable layout records nothing', () => {
        const held = overlay({ groupRevision: 4, presenceRevision: 6, version: 7 });
        setAcceptedOverlayById(OVERLAY_ID, held);

        expect(setAcceptedOverlayById(OVERLAY_ID, { ...held })).toBe('equal');
        expect(setAcceptedOverlayById(OVERLAY_ID, overlay({ groupRevision: 3, presenceRevision: 5, version: 6 })))
            .toBe('dominated-dropped');
        expect(setAcceptedOverlayById(OVERLAY_ID, overlay({ groupRevision: 5, presenceRevision: 5, version: 8 })))
            .toBe('incomparable-conflict');
        expect(readNewestTransition()).toBeUndefined();

        const current = overlay({ groupRevision: 5, presenceRevision: 5, version: 8, nextHopSessionIds: ['peer'] });
        expect(setCurrentAcceptedServerOverlayById(OVERLAY_ID, current)).toBe('adopted');
        expect(acceptedLayout()).toEqual(current);
        expect(readNewestTransition()).toBeUndefined();
    });

    it('a removal that no promotion follows records nothing', () => {
        setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 1 }));

        removeAcceptedOverlayById(OVERLAY_ID);
        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: undefined });

        expect(readNewestTransition()).toBeUndefined();
    });

    it('keeps the transitions of two promotions a second apart, newest first', () => {
        const first = overlay({ version: 1 });
        const second = overlay({ version: 2 });
        const third = overlay({ version: 3 });
        setAcceptedOverlayById(OVERLAY_ID, first);
        nowEpochMs = 2_000;
        setAcceptedOverlayById(OVERLAY_ID, second);
        nowEpochMs = 3_000;
        setPlannedOverlayById(OVERLAY_ID, third);

        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: toOverlayLayoutIdentity(third) });

        expect(readableLayoutTransitionsCache().readAllValues()).toEqual([[
            { replaced: second, replacedBy: toOverlayLayoutIdentity(third), replacedAtEpochMs: 3_000 },
            { replaced: first, replacedBy: toOverlayLayoutIdentity(second), replacedAtEpochMs: 2_000 }
        ]]);
    });

    it('drops a transition once its own largest window has passed', () => {
        promoteAt([1, 2], 2_000);
        nowEpochMs = 2_000 + MAX_RTC_REPLACED_LAYOUT_OVERLAP_MS - 1;
        setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 3 }));
        expect(readTransitions()?.map((transition) => transition.replaced.overlayVersion)).toEqual([2, 1]);

        nowEpochMs = 2_000 + MAX_RTC_REPLACED_LAYOUT_OVERLAP_MS;
        setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 4 }));
        expect(readTransitions()?.map((transition) => transition.replaced.overlayVersion)).toEqual([3, 2]);
    });

    // The clock is the earliest the server's time can be, and a wider sample moves that back while true time runs on.
    it('keeps the older transition when the clock reads back, and dates the new one no earlier than it', () => {
        promoteAt([1, 2], 20_000);
        nowEpochMs = 19_700;
        setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 3 }));

        expect(readTransitions()).toEqual([
            { replaced: overlay({ version: 2 }), replacedBy: toOverlayLayoutIdentity(overlay({ version: 3 })), replacedAtEpochMs: 20_000 },
            { replaced: overlay({ version: 1 }), replacedBy: toOverlayLayoutIdentity(overlay({ version: 2 })), replacedAtEpochMs: 20_000 }
        ]);
    });

    it('keeps the 16 most recent transitions and drops the oldest, even while the oldest one\'s window is still open', () => {
        setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 1 }));
        nowEpochMs += 100;
        setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 2 }));
        const oldest = readNewestTransition()!;
        for (let version = 3; version <= 18; version += 1) {
            nowEpochMs += 100;
            setAcceptedOverlayById(OVERLAY_ID, overlay({ version }));
        }

        const replacedVersions = readTransitions()?.map((transition) => transition.replaced.overlayVersion);
        expect(replacedVersions).toHaveLength(MAX_RECORDED_LAYOUT_TRANSITIONS);
        expect(replacedVersions).toEqual(Array.from({ length: 16 }, (_, index) => 17 - index));
        expect(oldest.replaced.overlayVersion).toBe(1);
        expect(nowEpochMs - oldest.replacedAtEpochMs).toBeLessThan(MAX_RTC_REPLACED_LAYOUT_OVERLAP_MS);
    });

    it('one replacement records one transition, whichever accepted path states the replacing layout again', () => {
        const replaced = overlay({ version: 1 });
        const replacing = overlay({ version: 2 });
        setAcceptedOverlayById(OVERLAY_ID, replaced);
        nowEpochMs = 2_000;
        setAcceptedOverlayById(OVERLAY_ID, replacing);
        const recorded = [{ replaced, replacedBy: toOverlayLayoutIdentity(replacing), replacedAtEpochMs: 2_000 }];
        expect(readTransitions()).toEqual(recorded);

        nowEpochMs = 3_000;
        expect(setAcceptedOverlayById(OVERLAY_ID, { ...replacing })).toBe('equal');
        expect(setCurrentAcceptedServerOverlayById(OVERLAY_ID, { ...replacing })).toBe('equal');
        setPlannedOverlayById(OVERLAY_ID, replacing);
        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: toOverlayLayoutIdentity(replacing) });
        expect(setAcceptedOverlayById(OVERLAY_ID, replaced)).toBe('dominated-dropped');

        expect(readTransitions()).toEqual(recorded);
    });

    it('clearing the layout clears its history', () => {
        promoteAt([1, 2, 3], 2_000);
        expect(readTransitions()).toHaveLength(2);

        removeAcceptedOverlayById(OVERLAY_ID);

        expect(readTransitions()).toBeUndefined();
    });

    it('a transition does not survive two repairs that return the accepted slot to the layout that made it', () => {
        const replaced = overlay({ groupRevision: 3, presenceRevision: 5, version: 6 });
        const promoted = overlay({ groupRevision: 4, presenceRevision: 6, version: 7 });
        const repair = overlay({ groupRevision: 5, presenceRevision: 5, version: 8 });
        promote(replaced, promoted);

        expect(setCurrentAcceptedServerOverlayById(OVERLAY_ID, repair)).toBe('adopted');
        expect(readNewestTransition()).toBeUndefined();

        expect(setCurrentAcceptedServerOverlayById(OVERLAY_ID, promoted)).toBe('adopted');
        expect(acceptedLayout()).toEqual(promoted);
        expect(readNewestTransition()).toBeUndefined();
    });

    it('a transition does not survive the removal and re-adoption of the layout that made it', () => {
        const replaced = overlay({ version: 1 });
        const promoted = overlay({ version: 2 });
        promote(replaced, promoted);

        removeAcceptedOverlayById(OVERLAY_ID);
        expect(setAcceptedOverlayById(OVERLAY_ID, promoted)).toBe('initial-set');

        expect(acceptedLayout()).toEqual(promoted);
        expect(readNewestTransition()).toBeUndefined();
    });

    it.each([
        { removal: 'by id', remove: (held: OverlayInfo) => removeAcceptedOverlayById(held.overlayId) },
        { removal: 'by group ref', remove: (held: OverlayInfo) => removeAcceptedOverlayByGroupRef(held.groupRef) },
        {
            removal: 'by id while unchanged',
            remove: (held: OverlayInfo) => removeAcceptedOverlayByIdIfUnchanged(held.overlayId, findAcceptedOverlayById(held.overlayId))
        },
        {
            removal: 'through a group snapshot that names no accepted layout',
            remove: (held: OverlayInfo) => reconcileAcceptedOverlayIdentity({ overlayId: held.overlayId, roomRef: ROOM, acceptedIdentity: undefined })
        }
    ])('a removal of the accepted layout clears the transition ($removal)', ({ remove }) => {
        const promoted = overlay({ version: 2 });
        promote(overlay({ version: 1 }), promoted);

        expect(remove(promoted)).toBe(true);

        expect(findAcceptedOverlayById(OVERLAY_ID)).toBeUndefined();
        expect(readNewestTransition()).toBeUndefined();
    });

    it('an accepted write that changes nothing keeps the transition', () => {
        const replaced = overlay({ groupRevision: 3, presenceRevision: 5, version: 6 });
        const promoted = overlay({ groupRevision: 4, presenceRevision: 6, version: 7 });
        promote(replaced, promoted);
        const recorded = readNewestTransition();

        expect(setAcceptedOverlayById(OVERLAY_ID, { ...promoted })).toBe('equal');
        expect(setAcceptedOverlayById(OVERLAY_ID, replaced)).toBe('dominated-dropped');
        expect(setAcceptedOverlayById(OVERLAY_ID, overlay({ groupRevision: 5, presenceRevision: 5, version: 8 })))
            .toBe('incomparable-conflict');

        expect(acceptedLayout()).toEqual(promoted);
        expect(readNewestTransition()).toEqual(recorded);
        expect(recorded?.replaced).toEqual(replaced);
    });

    it('a removed layout that takes the accepted slot records nothing and clears the transition', () => {
        const promoted = overlay({ version: 2 });
        promote(overlay({ version: 1 }), promoted);
        const retired: OverlayInfo = { ...promoted, state: 'removed', nextHopSessionIds: [] };

        expect(setAcceptedOverlayById(OVERLAY_ID, retired)).toBe('adopted');

        expect(readNewestTransition()).toBeUndefined();
    });

    it('a replaced layout that is not active is never recorded', () => {
        const active = overlay({ version: 1 });
        const retired: OverlayInfo = { ...active, state: 'removed', nextHopSessionIds: [] };
        setAcceptedOverlayById(OVERLAY_ID, active);
        expect(setAcceptedOverlayById(OVERLAY_ID, retired)).toBe('adopted');

        expect(setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 2 }))).toBe('adopted');

        expect(readNewestTransition()).toBeUndefined();
    });

    it('a planned layout that dominates the planned layout it replaces leaves no transition', () => {
        setPlannedOverlayById(OVERLAY_ID, overlay({ version: 1 }));

        expect(setPlannedOverlayById(OVERLAY_ID, overlay({ version: 2 }))).toBe('adopted');

        expect(readNewestTransition()).toBeUndefined();
    });
});

describe('overlay repository layout transitions when the group snapshot names the promoted layout before it arrives', () => {
    beforeEach(() => {
        nowEpochMs = 1_000;
        configureOverlayRepositories({
            plannedOverlays: { ttlMs: 60_000 },
            acceptedOverlays: { ttlMs: 60_000 },
            nowEpochMs: () => nowEpochMs
        });
    });

    it('records the transition at the removal, and the promoted layout\'s arrival keeps it', () => {
        const held = overlay({ version: 1, nextHopSessionIds: ['held-peer'] });
        const promoted = overlay({ version: 2, nextHopSessionIds: ['promoted-peer'] });
        setAcceptedOverlayById(OVERLAY_ID, held);
        nowEpochMs = 5_000;

        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: toOverlayLayoutIdentity(promoted) });

        const recorded = [{ replaced: held, replacedBy: toOverlayLayoutIdentity(promoted), replacedAtEpochMs: 5_000 }];
        expect(findAcceptedOverlayById(OVERLAY_ID)).toBeUndefined();
        expect(readTransitions()).toEqual(recorded);

        nowEpochMs = 6_000;
        expect(setAcceptedOverlayById(OVERLAY_ID, promoted)).toBe('initial-set');

        expect(readTransitions()).toEqual(recorded);
    });

    it('keeps the earlier entries of the chain, as an ordinary promotion does', () => {
        promoteAt([1, 2], 2_000);
        nowEpochMs = 3_000;

        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: toOverlayLayoutIdentity(overlay({ version: 3 })) });
        expect(setCurrentAcceptedServerOverlayById(OVERLAY_ID, overlay({ version: 3 }))).toBe('initial-set');

        expect(readTransitions()).toEqual([
            { replaced: overlay({ version: 2 }), replacedBy: toOverlayLayoutIdentity(overlay({ version: 3 })), replacedAtEpochMs: 3_000 },
            { replaced: overlay({ version: 1 }), replacedBy: toOverlayLayoutIdentity(overlay({ version: 2 })), replacedAtEpochMs: 2_000 }
        ]);
    });

    it.each([
        { order: 'incomparable', named: overlay({ groupRevision: 5, presenceRevision: 5, version: 8 }) },
        { order: 'dominated', named: overlay({ groupRevision: 3, presenceRevision: 5, version: 6 }) },
        { order: 'removed', named: { ...overlay({ groupRevision: 5, presenceRevision: 7, version: 8 }), state: 'removed' as const } }
    ])('records nothing when the snapshot names a layout that does not dominate the held one, or is not live ($order)', ({ named }) => {
        setAcceptedOverlayById(OVERLAY_ID, overlay({ groupRevision: 4, presenceRevision: 6, version: 7 }));

        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: toOverlayLayoutIdentity(named) });
        expect(readTransitions()).toBeUndefined();
        setAcceptedOverlayById(OVERLAY_ID, named);

        expect(readTransitions()).toBeUndefined();
    });

    it.each([
        { held: 'a bootstrap layout', layout: overlay({ version: 1, provenance: 'bootstrap' }) },
        { held: 'a removed layout', layout: { ...overlay({ version: 1 }), state: 'removed' as const } },
        { held: 'a layout of another room', layout: overlay({ version: 1, groupRef: OTHER_ROOM }) }
    ])('records nothing when the removed accepted layout is $held', ({ layout }) => {
        setAcceptedOverlayById(OVERLAY_ID, layout);
        const promoted = overlay({ version: 2 });

        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: toOverlayLayoutIdentity(promoted) });
        expect(readTransitions()).toBeUndefined();
        setAcceptedOverlayById(OVERLAY_ID, promoted);

        expect(readTransitions()).toBeUndefined();
    });

    it('an older layout than the named one that takes the empty slot clears the transition', () => {
        nameBeforeArrival(overlay({ version: 1 }), overlay({ version: 3 }), 5_000);

        expect(setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 2 }))).toBe('initial-set');

        expect(readTransitions()).toBeUndefined();
    });

    it('a newer layout than the named one that arrives first keeps the transition, replaced by it from the removal instant', () => {
        const held = overlay({ version: 1, nextHopSessionIds: ['held-peer'] });
        const newer = overlay({ version: 3 });
        nameBeforeArrival(held, overlay({ version: 2 }), 5_000);

        nowEpochMs = 5_900;
        expect(setAcceptedOverlayById(OVERLAY_ID, newer)).toBe('initial-set');

        expect(readTransitions()).toEqual([
            { replaced: held, replacedBy: toOverlayLayoutIdentity(newer), replacedAtEpochMs: 5_000 }
        ]);
    });

    it('a later snapshot that names a newer layout keeps the transition, and that layout\'s arrival keeps it too', () => {
        const held = overlay({ version: 1, nextHopSessionIds: ['held-peer'] });
        const newer = overlay({ version: 3 });
        nameBeforeArrival(held, overlay({ version: 2 }), 5_000);

        nowEpochMs = 5_500;
        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: toOverlayLayoutIdentity(newer) });

        const recorded = [{ replaced: held, replacedBy: toOverlayLayoutIdentity(newer), replacedAtEpochMs: 5_000 }];
        expect(readTransitions()).toEqual(recorded);
        nowEpochMs = 5_900;
        expect(setAcceptedOverlayById(OVERLAY_ID, newer)).toBe('initial-set');
        expect(readTransitions()).toEqual(recorded);
    });

    it('a newer layout that arrives first keeps the earlier entries of the chain as they were', () => {
        promoteAt([1, 2], 2_000);
        const older = readNewestTransition()!;
        nameBeforeArrival(overlay({ version: 2 }), overlay({ version: 3 }), 3_000);

        setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 4 }));

        expect(readTransitions()).toEqual([
            { replaced: overlay({ version: 2 }), replacedBy: toOverlayLayoutIdentity(overlay({ version: 4 })), replacedAtEpochMs: 3_000 },
            older
        ]);
    });

    it('snapshots that keep naming newer layouts before any arrives add no entry past the 16 kept', () => {
        setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 1 }));
        for (let version = 2; version <= 18; version += 1) {
            nowEpochMs += 100;
            setAcceptedOverlayById(OVERLAY_ID, overlay({ version }));
        }
        for (let version = 19; version <= 40; version += 1) {
            nowEpochMs += 100;
            reconcileAcceptedOverlayIdentity({
                overlayId: OVERLAY_ID,
                roomRef: ROOM,
                acceptedIdentity: toOverlayLayoutIdentity(overlay({ version }))
            });
        }

        const replacedVersions = readTransitions()?.map((transition) => transition.replaced.overlayVersion);
        expect(replacedVersions).toHaveLength(MAX_RECORDED_LAYOUT_TRANSITIONS);
        expect(replacedVersions).toEqual(Array.from({ length: 16 }, (_, index) => 18 - index));
    });

    it.each([
        { taker: 'a layout incomparable with the named one', layout: overlay({ groupRevision: 7, presenceRevision: 5, version: 9 }) },
        { taker: 'a newer layout of another room', layout: overlay({ version: 9, groupRef: OTHER_ROOM }) },
        { taker: 'a newer bootstrap layout', layout: overlay({ version: 9, provenance: 'bootstrap' }) },
        { taker: 'a newer removed layout', layout: { ...overlay({ version: 9 }), state: 'removed' as const } }
    ])('$taker that takes the empty slot clears the transition', ({ layout }) => {
        nameBeforeArrival(
            overlay({ groupRevision: 3, presenceRevision: 5, version: 6 }),
            overlay({ groupRevision: 5, presenceRevision: 7, version: 8 }),
            5_000
        );

        expect(setAcceptedOverlayById(OVERLAY_ID, layout)).toBe('initial-set');

        expect(readTransitions()).toBeUndefined();
    });

    it('a later snapshot that names a newer layout already removed clears the transition', () => {
        nameBeforeArrival(overlay({ version: 1 }), overlay({ version: 2 }), 5_000);

        reconcileAcceptedOverlayIdentity({
            overlayId: OVERLAY_ID,
            roomRef: ROOM,
            acceptedIdentity: { ...toOverlayLayoutIdentity(overlay({ version: 3 })), state: 'removed' }
        });

        expect(readTransitions()).toBeUndefined();
    });

    it('the promoted identity held by a layout of another room does not keep the transition', () => {
        setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 1 }));
        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: toOverlayLayoutIdentity(overlay({ version: 2 })) });

        setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 2, groupRef: OTHER_ROOM }));

        expect(readTransitions()).toBeUndefined();
    });

    it.each([
        { snapshot: 'an older layout', acceptedIdentity: toOverlayLayoutIdentity(overlay({ version: 2 })) },
        { snapshot: 'no layout', acceptedIdentity: undefined }
    ])('a later snapshot that names $snapshot before the arrival clears the transition', ({ acceptedIdentity }) => {
        nameBeforeArrival(overlay({ version: 1 }), overlay({ version: 3 }), 5_000);

        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity });
        expect(readTransitions()).toBeUndefined();
        setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 3 }));

        expect(readTransitions()).toBeUndefined();
    });

    it('the layout named first clears the transition when it arrives after a later snapshot named a newer one', () => {
        nameBeforeArrival(overlay({ version: 1 }), overlay({ version: 2 }), 5_000);
        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: toOverlayLayoutIdentity(overlay({ version: 3 })) });

        setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 2 }));

        expect(readTransitions()).toBeUndefined();
    });

    it('a snapshot that names the same layout again keeps the transition', () => {
        setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 1 }));
        const promotedIdentity = toOverlayLayoutIdentity(overlay({ version: 2 }));
        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: promotedIdentity });
        const recorded = readTransitions();

        nowEpochMs = 2_000;
        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: promotedIdentity });

        expect(readTransitions()).toEqual(recorded);
        expect(recorded).toHaveLength(1);
    });

    it('removing the room between the removal and the arrival clears the transition', () => {
        setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 1 }));
        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: toOverlayLayoutIdentity(overlay({ version: 2 })) });

        expect(removeAcceptedOverlayByGroupRef(ROOM)).toBe(false);
        expect(readTransitions()).toBeUndefined();
        setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 2 }));

        expect(readTransitions()).toBeUndefined();
    });

    it('keeps the removal instant when the clock steps back before the arrival', () => {
        setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 1 }));
        nowEpochMs = 5_000;
        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: toOverlayLayoutIdentity(overlay({ version: 2 })) });

        nowEpochMs = 4_000;
        setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 2 }));

        expect(readNewestTransition()?.replacedAtEpochMs).toBe(5_000);
    });
});

describe('overlay repository planned layouts a newer one overtook before a snapshot named them', () => {
    beforeEach(() => {
        nowEpochMs = 1_000;
        configureOverlayRepositories({
            plannedOverlays: { ttlMs: 60_000 },
            acceptedOverlays: { ttlMs: 60_000 },
            nowEpochMs: () => nowEpochMs
        });
        setAcceptedOverlayById(OVERLAY_ID, overlay({ version: 1 }));
    });

    function planThrough(version: number): void {
        for (let planned = 2; planned <= version; planned += 1) {
            setPlannedOverlayById(OVERLAY_ID, overlay({ version: planned }));
        }
    }

    function nameAccepted(named: OverlayInfo): void {
        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: toOverlayLayoutIdentity(named) });
    }

    it('accepts each layout as a snapshot names it, and keeps the newest one planned', () => {
        planThrough(4);

        for (const version of [2, 3]) {
            nameAccepted(overlay({ version }));
            expect(findAcceptedOverlayById(OVERLAY_ID)).toEqual(overlay({ version }));
            expect(findPlannedOverlayById(OVERLAY_ID)).toEqual(overlay({ version: 4 }));
        }
        nameAccepted(overlay({ version: 4 }));

        expect(findAcceptedOverlayById(OVERLAY_ID)).toEqual(overlay({ version: 4 }));
        expect(findPlannedOverlayById(OVERLAY_ID)).toBeUndefined();
        expect(readTransitions()?.map((transition) => transition.replaced.overlayVersion)).toEqual([3, 2, 1]);
    });

    it('keeps the four overtaken last and forgets the ones before', () => {
        planThrough(7);

        nameAccepted(overlay({ version: 2 }));
        expect(findAcceptedOverlayById(OVERLAY_ID)).toBeUndefined();
        nameAccepted(overlay({ version: 3 }));
        expect(findAcceptedOverlayById(OVERLAY_ID)?.overlayVersion).toBe(3);
    });

    it('accepts one that arrived after the newer one, however often it is delivered', () => {
        for (const version of [2, 6, 5, 4, 3, 3, 3]) {
            setPlannedOverlayById(OVERLAY_ID, overlay({ version }));
        }

        for (const version of [2, 3, 4, 5, 6]) {
            nameAccepted(overlay({ version }));
            expect(findAcceptedOverlayById(OVERLAY_ID)?.overlayVersion).toBe(version);
        }
    });

    it('accepts no layout but the exact one a snapshot names', () => {
        planThrough(4);

        nameAccepted(overlay({ version: 3, groupRevision: 8 }));

        expect(findAcceptedOverlayById(OVERLAY_ID)).toBeUndefined();
    });

    it.each([
        { layout: 'a bootstrap layout', overtaken: overlay({ version: 2, provenance: 'bootstrap' }) },
        { layout: 'a layout of another room', overtaken: overlay({ version: 2, groupRef: OTHER_ROOM }) }
    ])('does not keep $layout', ({ overtaken }) => {
        setPlannedOverlayById(OVERLAY_ID, overtaken);
        setPlannedOverlayById(OVERLAY_ID, overlay({ version: 3 }));

        nameAccepted(overlay({ version: 2 }));

        expect(findAcceptedOverlayById(OVERLAY_ID)).toBeUndefined();
    });

    it('forgets them when the server says the room has no planned layout', () => {
        planThrough(3);
        removePlannedOverlayByIdIfUnchanged(OVERLAY_ID, findPlannedOverlayById(OVERLAY_ID));
        setPlannedOverlayById(OVERLAY_ID, overlay({ version: 4 }));

        nameAccepted(overlay({ version: 2 }));

        expect(findAcceptedOverlayById(OVERLAY_ID)).toBeUndefined();
    });

    it('keeps them when the planned layout changed since the server was asked', () => {
        planThrough(3);
        const observed = findPlannedOverlayById(OVERLAY_ID);
        setPlannedOverlayById(OVERLAY_ID, overlay({ version: 4 }));

        removePlannedOverlayByIdIfUnchanged(OVERLAY_ID, observed);
        nameAccepted(overlay({ version: 2 }));

        expect(findAcceptedOverlayById(OVERLAY_ID)?.overlayVersion).toBe(2);
    });

    it('accepted layouts that replace each other take none of their places', () => {
        planThrough(7);
        for (const version of [10, 11, 12, 13, 14]) {
            setAcceptedOverlayById(OVERLAY_ID, overlay({ version }));
        }
        removeAcceptedOverlayByGroupRef(ROOM);

        nameAccepted(overlay({ version: 3 }));

        expect(findAcceptedOverlayById(OVERLAY_ID)?.overlayVersion).toBe(3);
    });

    it('forgets them when the session leaves the room', () => {
        planThrough(3);
        removePlannedOverlayByGroupRef(ROOM);
        removeAcceptedOverlayByGroupRef(ROOM);
        setPlannedOverlayById(OVERLAY_ID, overlay({ version: 4 }));

        nameAccepted(overlay({ version: 2 }));

        expect(findAcceptedOverlayById(OVERLAY_ID)).toBeUndefined();
    });
});

describe('overlay repository planned layout the accepted identity has passed', () => {
    beforeEach(() => {
        configureOverlayRepositories({
            plannedOverlays: { ttlMs: 60_000 },
            acceptedOverlays: { ttlMs: 60_000 },
            nowEpochMs: () => 1_000
        });
    });

    it('a group snapshot that accepts a removed tombstone drops the active server planned layout at the same tuple', () => {
        const planned = overlay({ version: 2 });
        setPlannedOverlayById(OVERLAY_ID, planned);

        expect(reconcileAcceptedOverlayIdentity({
            overlayId: OVERLAY_ID,
            roomRef: ROOM,
            acceptedIdentity: { ...toOverlayLayoutIdentity(planned), state: 'removed' }
        })).toBe(true);

        expect(findPlannedOverlayById(OVERLAY_ID)).toBeUndefined();
        expect(findAcceptedOverlayById(OVERLAY_ID)).toBeUndefined();
    });

    it('a removed tombstone the snapshot names still refuses the layout it ended, when that arrives late', () => {
        const ended = overlay({ version: 1 });
        setAcceptedOverlayById(OVERLAY_ID, ended);
        const tombstone: OverlayInfo = { ...overlay({ version: 2 }), state: 'removed' };
        setPlannedOverlayById(OVERLAY_ID, tombstone);
        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: toOverlayLayoutIdentity(tombstone) });

        expect(setAcceptedOverlayById(OVERLAY_ID, ended)).toBe('dominated-dropped');
        expect(findAcceptedOverlayById(OVERLAY_ID)).toBeUndefined();
    });

    it('a group snapshot keeps a bootstrap planned layout whose tuple the accepted identity has passed', () => {
        const bootstrap = overlay({ version: 1, provenance: 'bootstrap' });
        setPlannedOverlayById(OVERLAY_ID, bootstrap);

        expect(reconcileAcceptedOverlayIdentity({
            overlayId: OVERLAY_ID,
            roomRef: ROOM,
            acceptedIdentity: toOverlayLayoutIdentity(overlay({ version: 2 }))
        })).toBe(false);

        expect(findPlannedOverlayById(OVERLAY_ID)).toEqual(bootstrap);
    });

    it('an accepted identity that has passed a bootstrap planned layout does not remove it', () => {
        const bootstrap = overlay({ version: 1, provenance: 'bootstrap' });
        setPlannedOverlayById(OVERLAY_ID, bootstrap);

        expect(removePlannedOverlayByIdIfReachedBy(OVERLAY_ID, toOverlayLayoutIdentity(overlay({ version: 2 })))).toBe(false);

        expect(findPlannedOverlayById(OVERLAY_ID)).toEqual(bootstrap);
    });
});

/** A room's real change from a full mesh to a path, then what the server states next, in the slot of the session `a`. */
describe('overlay repository layout transitions when the room states its layout again', () => {
    const MESH = placedOverlay({ version: 3, groupRevision: 7, tree: { a: ['b', 'c'], b: ['a', 'c'], c: ['a', 'b'] } });
    const PATH_TREE = { a: ['b'], b: ['a', 'c'], c: ['b'] };
    const PATH = placedOverlay({ version: 4, groupRevision: 8, tree: PATH_TREE });
    const RESTATED = placedOverlay({ version: 4, groupRevision: 9, tree: { c: ['b'], b: ['a', 'c'], a: ['b'] } });
    const RESTATED_AGAIN = placedOverlay({ version: 4, groupRevision: 10, tree: PATH_TREE });

    beforeEach(() => {
        nowEpochMs = 1_000;
        configureOverlayRepositories({
            plannedOverlays: { ttlMs: 60_000 },
            acceptedOverlays: { ttlMs: 60_000 },
            nowEpochMs: () => nowEpochMs
        });
        setAcceptedOverlayById(OVERLAY_ID, MESH);
        nowEpochMs = 2_000;
        setAcceptedOverlayById(OVERLAY_ID, PATH);
        nowEpochMs = 3_000;
    });

    const meshReplacedBy = (layout: OverlayInfo) => [
        { replaced: MESH, replacedBy: toOverlayLayoutIdentity(layout), replacedAtEpochMs: 2_000 }
    ];

    it('keeps the layout really replaced as the newest one, from the instant it was replaced', () => {
        expect(setCurrentAcceptedServerOverlayById(OVERLAY_ID, RESTATED)).toBe('adopted');
        expect(readTransitions()).toEqual(meshReplacedBy(RESTATED));

        nowEpochMs = 4_000;
        setCurrentAcceptedServerOverlayById(OVERLAY_ID, RESTATED_AGAIN);
        expect(readTransitions()).toEqual(meshReplacedBy(RESTATED_AGAIN));
    });

    it('keeps the layouts replaced before that one too', () => {
        const newer = placedOverlay({ version: 5, groupRevision: 9, tree: { a: ['c'], b: ['c'], c: ['a', 'b'] } });
        const newerRestated = placedOverlay({ version: 5, groupRevision: 10, tree: { a: ['c'], b: ['c'], c: ['a', 'b'] } });
        setCurrentAcceptedServerOverlayById(OVERLAY_ID, newer);
        setCurrentAcceptedServerOverlayById(OVERLAY_ID, newerRestated);

        expect(readTransitions()).toEqual([
            { replaced: PATH, replacedBy: toOverlayLayoutIdentity(newerRestated), replacedAtEpochMs: 3_000 },
            ...meshReplacedBy(PATH)
        ]);
    });

    it('does so too when the room names the new stamp before the layout arrives', () => {
        reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: toOverlayLayoutIdentity(RESTATED) });
        nowEpochMs = 3_500;
        expect(setCurrentAcceptedServerOverlayById(OVERLAY_ID, RESTATED)).toBe('initial-set');

        expect(readTransitions()).toEqual(meshReplacedBy(RESTATED));
    });

    it.each([
        { taker: 'the same number with other neighbours', version: 4, tree: { a: ['c'], b: ['c'], c: ['a', 'b'] } },
        { taker: 'the same number with other neighbours of another session', version: 4, tree: { a: ['b'], b: ['a'], c: [] } },
        { taker: 'a newer number with the same neighbours', version: 5, tree: PATH_TREE }
    ])('records a replacement by $taker', ({ version, tree }) => {
        setCurrentAcceptedServerOverlayById(OVERLAY_ID, placedOverlay({ version, groupRevision: 9, tree }));

        expect(readTransitions()?.map((transition) => transition.replaced)).toEqual([PATH, MESH]);
    });

    it('records nothing when no layout was replaced before the one stated again', () => {
        removeAcceptedOverlayById(OVERLAY_ID);
        setAcceptedOverlayById(OVERLAY_ID, PATH);
        setCurrentAcceptedServerOverlayById(OVERLAY_ID, RESTATED);

        expect(readNewestTransition()).toBeUndefined();
    });

    it('still clears the history when the room is removed after the layout was stated again', () => {
        setCurrentAcceptedServerOverlayById(OVERLAY_ID, RESTATED);
        removeAcceptedOverlayByGroupRef(ROOM);

        expect(readTransitions()).toBeUndefined();
    });
});

function placedOverlay(input: {
    readonly version: number;
    readonly groupRevision: number;
    readonly tree: Readonly<Record<string, readonly string[]>>;
}): OverlayInfo {
    return overlay({
        version: input.version,
        groupRevision: input.groupRevision,
        presenceRevision: 3,
        nextHopSessionIds: input.tree.a,
        nextHopsBySessionId: input.tree
    });
}

function promote(replaced: OverlayInfo, promoted: OverlayInfo): void {
    setAcceptedOverlayById(OVERLAY_ID, replaced);
    expect(setAcceptedOverlayById(OVERLAY_ID, promoted)).toBe('adopted');
    expect(readNewestTransition()?.replaced).toEqual(replaced);
}

/** `held` is accepted, then a group snapshot names `named` accepted at `atEpochMs`, before `named` arrives. */
function nameBeforeArrival(held: OverlayInfo, named: OverlayInfo, atEpochMs: number): void {
    setAcceptedOverlayById(OVERLAY_ID, held);
    nowEpochMs = atEpochMs;
    reconcileAcceptedOverlayIdentity({ overlayId: OVERLAY_ID, roomRef: ROOM, acceptedIdentity: toOverlayLayoutIdentity(named) });
    expect(findAcceptedOverlayById(OVERLAY_ID)).toBeUndefined();
    expect(readNewestTransition()).toEqual({ replaced: held, replacedBy: toOverlayLayoutIdentity(named), replacedAtEpochMs: atEpochMs });
}

/** The most recent transition. */
function readNewestTransition(): OverlayLayoutTransition | undefined {
    return readTransitions()?.[0];
}

function readTransitions(): readonly OverlayLayoutTransition[] | undefined {
    return readableLayoutTransitionsCache().read(OVERLAY_ID);
}

/** Accepts each version in turn, the second at `firstPromotionAtEpochMs` and each next one a second later. */
function promoteAt(versions: readonly number[], firstPromotionAtEpochMs: number): void {
    setAcceptedOverlayById(OVERLAY_ID, overlay({ version: versions[0]! }));
    versions.slice(1).forEach((version, index) => {
        nowEpochMs = firstPromotionAtEpochMs + index * 1_000;
        expect(setAcceptedOverlayById(OVERLAY_ID, overlay({ version }))).toBe('adopted');
    });
}

function acceptedLayout(): OverlayInfo {
    const accepted = findAcceptedOverlayById(OVERLAY_ID);
    expect(accepted).toBeDefined();
    return accepted!;
}

interface OverlayFixtureInput {
    readonly groupRevision?: number;
    readonly presenceRevision?: number;
    readonly version: number;
    readonly nextHopSessionIds?: readonly string[];
    readonly nextHopsBySessionId?: OverlayInfo['nextHopsBySessionId'];
    readonly provenance?: OverlayInfo['provenance'];
    readonly groupRef?: GroupRef;
}

function overlay(input: OverlayFixtureInput): OverlayInfo {
    const groupRef = input.groupRef ?? ROOM;
    return {
        sourceGroupStateCausalRevision: {
            groupRevision: input.groupRevision ?? input.version,
            presenceRevision: input.presenceRevision ?? input.version
        },
        provenance: input.provenance ?? 'server',
        state: 'active',
        overlayId: toScopedOverlayId(groupRef),
        groupRef,
        topology: 'tree',
        name: 'Room',
        createdByClientId: 'server',
        createdAtEpochMs: 1,
        nextHopSessionIds: [...(input.nextHopSessionIds ?? [])],
        nextHopsBySessionId: input.nextHopsBySessionId,
        degreeLimit: 5,
        overlayVersion: input.version,
        updatedAtEpochMs: input.version
    };
}
