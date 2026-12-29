import { controlsMotion } from '../abilities/ability.ts';
import { proposePower } from '../abilities/movement-power.ts';
import type { LibraryVersion } from '../library/library-version.ts';
import type { WorkingDraft } from '../library/working-drafts.ts';
import type { FjordWorld, WorldObject } from './fjord-world.ts';
import { fliesOverWater } from './geometry/placement-bounds.ts';
import { withPlacement } from './history/build-workspace.ts';
import { confirmPlacement, place } from './placement/confirm-placement.ts';
import { placeRevision } from './placement/place-revision.ts';
import { preview } from './placement/preview.ts';
import { requiredResidentSurface } from './placement/resident-surface.ts';
import {
    beginCollection,
    beginCopy,
    beginPlacement,
    cancelPlacement,
    placeAt
} from './placement/start-placement.ts';
import { saveRelease } from './release/save-release.ts';
import {
    create,
    mode,
    prepareCreation
} from './studio/creation-mode.ts';
import { depth, resolveRevision } from './studio/drawing-revision.ts';
import {
    paint,
    remove,
    reshape,
    sculpt,
    update
} from './studio/edit-blocks.ts';
import {
    applyChanges,
    cancelEdit,
    editCreation,
    saveAsNew
} from './studio/edit-creation.ts';
import {
    commit,
    history,
    homeInPlay,
    renameShoreFriend,
    shapeInPlay
} from './studio/editor-history.ts';
import { freshPaper } from './studio/fresh-paper.ts';
import {
    openDraftCopy,
    playLibraryCopy,
    resolveUnfinishedWork
} from './studio/open-draft-copy.ts';
import { outline } from './studio/outline-preview.ts';
import {
    join,
    leave,
    saveRoomCopy
} from './studio/room-participation.ts';
import {
    finishTest,
    group,
    multi,
    pickTarget,
    select,
    testGame,
    tryObject,
    ungroup
} from './studio/selection-tools.ts';
import { StudioSession } from './studio/studio-session.ts';
import {
    linkPortal,
    travel,
    visitCompanionHome
} from './studio/world-travel.ts';
import type { WorldLibrary } from './world-library.ts';

export namespace Studio {
    export interface ResidentPlay {
        readonly entry: NonNullable<StudioSession['released']>;
        readonly actor: 'Explorer' | 'Resident';
        readonly label: 'Visit nearby' | 'Steer it' | 'Swim as it';
        readonly separateView: boolean;
    }

    export type WorkshopSelection = 'Shape' | 'Parts' | 'Powers' | 'Animate' | 'Abilities';

    export interface WorkshopTray {
        readonly draft: WorldObject;
        readonly panel: WorkshopSelection;
        readonly open: boolean;
        readonly expanded: boolean;
    }

    export interface Dependencies {
        readonly library: WorldLibrary;
        readonly nextId: () => string;
    }
}
export class Studio {
    private readonly session: StudioSession;
    gridSnap = false;
    workshopTray?: Studio.WorkshopTray;
    // A shape trial temporarily unmounts the workshop. Only reopen the original draft's tools.
    shapeTrial?: { readonly world: string; readonly draft: string; };
    readonly subscribe;
    readonly snapshot;
    readonly dispose;
    readonly nextId;
    readonly quality;
    readonly message;
    readonly takeRelease;
    readonly drawTool;
    readonly brush;
    readonly dragBrush;
    readonly ink;
    readonly tool;
    readonly terrainTool;
    readonly partTool;
    readonly join;
    readonly saveRoomCopy;
    readonly leave;
    readonly pickTarget;
    readonly select;
    readonly multi;
    readonly group;
    readonly ungroup;
    readonly tryObject;
    readonly finishTest;
    readonly linkPortal;
    readonly travel;
    readonly visitCompanionHome;
    readonly mode;
    readonly freshPaper;
    readonly create;
    readonly outline;
    readonly saveRelease;
    readonly commit;
    readonly history;
    readonly shapeInPlay;
    readonly homeInPlay;
    readonly renameShoreFriend;
    readonly update;
    readonly reshape;
    readonly paint;
    readonly sculpt;
    readonly remove;
    readonly depth;
    readonly resolveRevision;
    readonly editCreation;
    readonly cancelEdit;
    readonly applyChanges;
    readonly saveAsNew;
    readonly beginCopy;
    readonly beginCollection;
    readonly beginPlacement;
    readonly cancelPlacement;
    readonly placeAt;
    readonly preview;
    readonly confirmPlacement;
    readonly place;
    constructor(dependencies: Studio.Dependencies) {
        const session = new StudioSession(dependencies);
        this.session = session;
        this.subscribe = session.subscribe;
        this.snapshot = session.snapshot;
        this.dispose = session.dispose.bind(session);
        this.nextId = session.nextId.bind(session);
        this.quality = session.quality.bind(session);
        this.message = session.message.bind(session);
        this.takeRelease = session.takeRelease.bind(session);
        this.drawTool = session.drawTool.bind(session);
        this.brush = session.brush.bind(session);
        this.dragBrush = session.dragBrush.bind(session);
        this.ink = session.ink.bind(session);
        this.tool = session.tool.bind(session);
        this.terrainTool = session.terrainTool.bind(session);
        this.partTool = session.partTool.bind(session);
        this.join = join.bind(undefined, session);
        this.saveRoomCopy = saveRoomCopy.bind(undefined, session);
        this.leave = leave.bind(undefined, session);
        this.pickTarget = pickTarget.bind(undefined, session);
        this.select = select.bind(undefined, session);
        this.multi = multi.bind(undefined, session);
        this.group = group.bind(undefined, session);
        this.ungroup = ungroup.bind(undefined, session);
        this.tryObject = tryObject.bind(undefined, session);
        this.finishTest = finishTest.bind(undefined, session);
        this.linkPortal = linkPortal.bind(undefined, session);
        this.travel = travel.bind(undefined, session);
        this.visitCompanionHome = visitCompanionHome.bind(undefined, session);
        this.mode = mode.bind(undefined, session);
        this.freshPaper = freshPaper.bind(undefined, session);
        this.create = create.bind(undefined, session);
        this.outline = outline.bind(undefined, session);
        this.saveRelease = saveRelease.bind(undefined, session);
        this.commit = commit.bind(undefined, session);
        this.history = history.bind(undefined, session);
        this.shapeInPlay = shapeInPlay.bind(undefined, session);
        this.homeInPlay = homeInPlay.bind(undefined, session);
        this.renameShoreFriend = renameShoreFriend.bind(undefined, session);
        this.update = update.bind(undefined, session);
        this.reshape = reshape.bind(undefined, session);
        this.paint = paint.bind(undefined, session);
        this.sculpt = sculpt.bind(undefined, session);
        this.remove = remove.bind(undefined, session);
        this.depth = depth.bind(undefined, session);
        this.resolveRevision = resolveRevision.bind(undefined, session);
        this.editCreation = editCreation.bind(undefined, session);
        this.cancelEdit = cancelEdit.bind(undefined, session);
        this.applyChanges = applyChanges.bind(undefined, session);
        this.saveAsNew = saveAsNew.bind(undefined, session);
        this.beginCopy = beginCopy.bind(undefined, session);
        this.beginCollection = beginCollection.bind(undefined, session);
        this.beginPlacement = beginPlacement.bind(undefined, session);
        this.cancelPlacement = cancelPlacement.bind(undefined, session);
        this.placeAt = placeAt.bind(undefined, session);
        this.preview = preview.bind(undefined, session);
        this.confirmPlacement = confirmPlacement.bind(undefined, session);
        this.place = place.bind(undefined, session);
    }
    get unfinishedWork() {
        return resolveUnfinishedWork(this.session);
    }
    openDraftCopy(entry: LibraryVersion | WorkingDraft, links: ReadonlyMap<string, string>) {
        return openDraftCopy(this.session, entry, links);
    }
    playLibraryCopy(entry: LibraryVersion | WorkingDraft, links: ReadonlyMap<string, string>) {
        return playLibraryCopy(this.session, entry, links);
    }
    testGame(rehearsal?: FjordWorld) {
        testGame(this.session, rehearsal);
    }
    retryWorkspace() {
        const view = this.snapshot();
        if (
            view.draftSaveFailed && !view.draftSaving && !view.busy && view.status === 'Saved' && !this.room &&
            !view.testing
        ) {
            this.session.saveWorkspace();
            this.session.publish({});
        }
    }
    get companion() {
        return this.session.companion;
    }
    get files() {
        return this.session.files;
    }
    get graphics() {
        return this.session.graphics;
    }
    get room() {
        return this.session.room;
    }
    get roomCopyStatus() {
        return this.session.roomCopyStatus;
    }
    get roomCopyNotice() {
        return this.session.roomCopyNotice;
    }
    get selection() {
        return this.session.selection;
    }
    resolveResidentPlay(item: WorldObject): Studio.ResidentPlay {
        const steer = item.abilities?.enabled.some(controlsMotion);
        const entry = steer ? item.id : { visit: item.id, action: item.swim ? 'Become' : 'Nearby' } as const;

        // A companion meeting takes precedence over steering or swimming at session entry.
        const { bond } = this.companion.snapshot();
        const meeting = bond?.world === this.snapshot().world.id && bond.object === item.id;
        if (meeting || (!steer && !item.swim)) {
            return { entry, actor: 'Explorer', label: 'Visit nearby', separateView: !meeting };
        }
        return { entry, actor: 'Resident', label: steer ? 'Steer it' : 'Swim as it', separateView: !steer };
    }
    canPlayResident(item: WorldObject) {
        const { world, status, pending, editing } = this.snapshot();
        return !this.room && !world.game && status === 'Saved' && !pending && !editing && world.objects.includes(item);
    }
    playResident(item: WorldObject) {
        if (!this.canPlayResident(item)) {
            return false;
        }
        this.mode('Play', this.resolveResidentPlay(item).entry);
        return true;
    }
    editPowers() {
        const resident = this.selection;
        const { world, mode, editing, pending } = this.snapshot();
        if (!resident || this.room || world.game || mode !== 'Build' || editing || pending) {
            return;
        }
        this.workshopTray = { draft: resident, panel: 'Powers', open: true, expanded: false };
        return this.editCreation();
    }
    get arrival() {
        const { arrival, mode, world, testing } = this.snapshot();
        return arrival && arrival === this.selection && mode === 'Build' && !this.room && !world.game && !testing
            ? arrival
            : undefined;
    }
    get sketch() {
        return this.session.sketch;
    }
    get canUndo() {
        return this.session.canUndo;
    }
    get previousSwimmer() {
        const { mode, world, draft, editing, testing, busy, status, pending } = this.snapshot();
        if (
            mode !== 'Create' || this.room || world.game || testing || busy || status !== 'Saved' ||
            this.savingPlacement || pending || !editing || editing.group || editing.swim || !draft || draft.swim ||
            draft.id !== editing.id || !world.objects.includes(editing)
        ) {
            return;
        }
        const previous = this.session.tabs.building.peek(false);
        if (!previous || previous.expected !== world || previous.superseded || previous.world.id !== world.id) {
            return;
        }
        const swimmer = previous.world.objects.find((item) => item.id === editing.id);
        if (!swimmer?.swim || swimmer.group) {
            return;
        }
        if (fliesOverWater(editing) || requiredResidentSurface(swimmer, editing) === 'Land') {
            return swimmer;
        }
    }
    previewSwimReturn(source: WorldObject, previous: WorldObject) {
        if (source !== this.snapshot().draft || !previous?.swim || previous !== this.previousSwimmer) {
            this.message('The creation changed. Choose Swim again.');
            return;
        }
        const candidate = proposePower(this.snapshot().world, source, 'Swim');
        if (typeof candidate === 'string') {
            this.message(candidate);
            return;
        }
        // The old route already uses world coordinates. Restore it after translating the current body.
        const body = withPlacement(candidate, { ...previous, scale: source.scale });
        placeRevision(this.session, { ...body, speed: previous.speed, swim: previous.swim }, 'return');
    }
    canUndoSwimmer(id: string) {
        const { world, mode, testing, busy, status } = this.snapshot();
        if (
            mode !== 'Play' || testing || busy || status !== 'Saved' || this.room || this.savingPlacement ||
            world.game || !this.canUndo
        ) {
            return false;
        }
        const previous = this.session.tabs.building.peek(false);
        const item = world.objects.at(-1);
        if (
            !previous || previous.expected !== world || previous.superseded || !item?.swim || item.id !== id ||
            previous.world.objects.length + 1 !== world.objects.length ||
            previous.world.objects.some((other) => other.id === id)
        ) {
            return false;
        }
        const { bond, friends } = this.companion.snapshot();
        return ![bond, ...friends].some((friend) => friend?.world === world.id && friend.object === id);
    }
    get canRedo() {
        return this.session.canRedo;
    }
    previewCreation() {
        return prepareCreation(this.session, 'wake-preview');
    }
    get draftMatchesDrawing() {
        return this.session.draftMatchesDrawing;
    }
    get savingWorld() {
        const { status, draftSaving, archiving } = this.snapshot();
        return status === 'Saving' || status === 'Saved' && (draftSaving || archiving);
    }
    get savingPlacement() {
        return this.snapshot().archiving;
    }
}
