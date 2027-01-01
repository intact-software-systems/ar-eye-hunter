import * as THREE from 'three';

import { ThreeRigidModels } from '../../../../packages/game-assets/three/three-rigid-models.ts';

import type { Explorer } from '../controls/explorer/explorer.ts';
import { SpatialStage } from '../controls/profiles/spatial-stage.ts';
import type { SceneHit } from '../drawing/extrusion.ts';
import type { BlockStroke } from '../drawing/sculpt/block-stroke.ts';
import type { PartPose } from '../parts/animation/animation.ts';
import type { ExplorerActivity } from '../play/explorer-activity.ts';
import type { GesturePose } from '../play/explorer-gesture.ts';
import type { PlayFrame } from '../play/solo-play.ts';
import type { Terrain } from '../terrain/landscapes.ts';
import { cameraDepth } from '../terrain/swimming-water.ts';
import type { TerrainTool } from '../terrain/terrain-editor.tsx';
import type { CompanionHouse, GrowthStage } from '../world/companion-choice.ts';
import type {
    FjordWorld,
    GroundPoint,
    WorldObject
} from '../world/fjord-world.ts';
import { BuildCamera } from './camera/build-camera.ts';
import type { CameraView } from './camera/camera-framing.ts';
import { meetingTicks, type CompanionGesture } from './companions/companion-reaction.ts';
import type { Attention } from './companions/invention-interest.ts';
import { neighbourToy, type Neighbours } from './companions/neighbour-toy.ts';
import type { BuildMarker } from './editing/build-markers.ts';
import { displayCreations } from './editing/display-creations.ts';
import {
    castRay,
    groundPoint,
    inRectangle,
    pick,
    placement
} from './editing/scene-picking.ts';
import {
    edit,
    finishMotion,
    focus,
    orbit,
    pinch,
    revealDrawing,
    snap,
    survey
} from './editing/stage-editor.ts';
import { FacePreview, type ButterflyTarget } from './face/face-preview.ts';
import type { GraphicsQuality } from './graphics-quality.ts';
import { hitsVisibleActor, visibleCreations } from './hits-visible-actor.ts';
import { drawPhoto, type Photo } from './rendering/draw-frame.ts';
import { play } from './rendering/play-frame.ts';
import { SceneStage, type ScenePreview } from './rendering/scene-stage.ts';
import { environment, freezePreview } from './rendering/stage-terrain.ts';
import {
    greetCompanion,
    meetResident,
    noticeInventions,
    placeCompanionHome,
    plantGarden,
    showWildlife
} from './rendering/stage-visitors.ts';

export namespace FjordScene {
    export interface SculptPreview {
        readonly item: WorldObject;
        readonly stroke: BlockStroke;
    }

    export interface PlayOptions {
        readonly sandbox?: boolean;
        readonly focus?: string;
        readonly framePortal?: boolean;
        readonly walker?: GroundPoint;
        readonly gesture?: GesturePose;
        readonly form?: WorldObject;
        readonly pilot?: 'Drive' | 'Fly';
        readonly activity?: ExplorerActivity;
    }
}

export class FjordScene {
    private readonly stage: SceneStage;

    constructor(canvas: HTMLCanvasElement, graphics: GraphicsQuality, models?: ThreeRigidModels) {
        this.stage = new SceneStage(canvas, graphics, models);
    }
    get water() {
        return this.stage.water;
    }
    get partTool() {
        return this.stage.partTool;
    }
    set partTool(value: SceneStage['partTool']) {
        this.stage.partTool = value;
    }
    get link() {
        return this.stage.link;
    }
    set link(value: SceneStage['link']) {
        this.stage.link = value;
    }
    get onView() {
        return this.stage.onView;
    }
    set onView(value: SceneStage['onView']) {
        this.stage.onView = value;
    }
    get onTerrainReady() {
        return this.stage.onTerrainReady;
    }
    set onTerrainReady(value: SceneStage['onTerrainReady']) {
        this.stage.onTerrainReady = value;
    }
    get view() {
        return this.stage.build.view;
    }
    get angles() {
        return this.stage.build.angles;
    }
    get aspect() {
        return this.stage.camera.aspect;
    }
    resize() {
        return this.stage.resize();
    }
    environment(terrain?: Terrain, tool?: TerrainTool, game?: FjordWorld['game']) {
        this.finishMotion();
        environment(this.stage, { terrain, tool, game });
    }
    show(objects: readonly WorldObject[], selected: string, preview: ScenePreview | false) {
        return displayCreations(this.stage, objects, { selected, preview });
    }
    startDrawing(item: WorldObject) {
        this.finishMotion();
        return new SpatialStage(this.stage, item, this);
    }
    previewPatch(current: WorldObject, next: WorldObject) {
        const { disposed, objects, preview } = this.stage;
        if (!disposed && preview && preview.isolated && objects.get(current.id)?.item === current) {
            this.show([next], '', preview);
            this.stage.draw();
        }
    }
    showMirror(axis: BlockStroke['mirror']) {
        if (!this.stage.disposed && this.stage.workshop?.showMirror(axis)) {
            this.stage.draw();
        }
    }
    showSculptFootprint(preview: FjordScene.SculptPreview | undefined) {
        const { markers, objects, disposed, playing, settle } = this.stage;
        if (disposed || playing) {
            return;
        }
        const entry = preview && objects.get(preview.item.id);
        if (preview && entry?.item === preview.item && !settle) {
            markers.showFootprint(entry, preview.stroke);
            this.stage.draw();
        }
        else if (markers.clearFootprint()) {
            this.stage.draw();
        }
    }
    showPointers(markers: readonly BuildMarker[]) {
        if (this.stage.disposed || this.stage.playing || this.stage.preview) {
            return 0;
        }
        const count = this.stage.markers.show(markers, this.stage.objects);
        this.stage.draw();
        return count;
    }

    edit(options: Omit<BuildCamera.Workspace, 'companions'> & { companions?: readonly WorldObject[]; }) {
        return edit(this.stage, options);
    }
    replayDrawing(id: string) {
        revealDrawing(this.stage, id, 'replay');
    }
    arrive(id: string, wake: PartPose) {
        this.stage.objects.get(id)?.arrive(wake);
    }
    finishMotion() {
        return finishMotion(this.stage);
    }
    snap(view: CameraView) {
        return snap(this.stage, view);
    }
    focus(item: WorldObject | undefined) {
        return focus(this.stage, item);
    }
    startFacePreview(item: WorldObject, target?: ButterflyTarget) {
        this.stage.facePreview?.dispose();
        this.environment();
        this.stage.playing = true;
        this.show([item], '', false);
        this.stage.scene.background = new THREE.Color(0x304962);
        this.stage.scene.fog = null;
        for (const child of this.stage.scene.children) {
            if (child instanceof THREE.Mesh) {
                child.visible = false;
            }
        }
        const preview = new FacePreview(this.stage.objects.get(item.id)!, this.stage.camera);
        this.stage.facePreview = preview;
        this.stage.scene.add(preview.visitor);
        return (seconds: number) => {
            this.stage.playTime = preview.advance(seconds, this.stage.reducedMotion.matches, target);
            this.stage.draw();
        };
    }
    previewTime(seconds: number) {
        this.stage.surveySeconds = seconds;
        this.stage.draw();
    }
    survey(point: GroundPoint) {
        return survey(this.stage, point);
    }
    orbit(horizontal: number, vertical: number, zoom: number) {
        return orbit(this.stage, { horizontal, vertical, zoom });
    }
    pinch(dx: number, dy: number, zoom: number) {
        return pinch(this.stage, { dx, dy, zoom });
    }
    inRectangle(rect = this.stage.renderer.domElement.getBoundingClientRect()) {
        return inRectangle(this.stage, rect);
    }
    placement(point: GroundPoint, pending: WorldObject, grid: boolean) {
        return placement(this.stage, point, { pending, grid });
    }
    projectGround(point: GroundPoint) {
        const height = this.stage.surface(point);
        const pixel = new THREE.Vector3(point.x, height, point.z).project(this.stage.lens);
        return { left: (1 + pixel.x) * 50, top: (1 - pixel.y) * 50 };
    }
    ground(point: GroundPoint): GroundPoint | undefined {
        return groundPoint(this.stage, point);
    }
    pick(point: GroundPoint): SceneHit | undefined {
        return pick(this.stage, point);
    }
    pickCreations(point: GroundPoint) {
        const roots = new Map<THREE.Object3D, string>();
        for (const [id, entry] of this.stage.objects) {
            roots.set(entry.root, id);
        }
        return visibleCreations(castRay(this.stage, point), this.stage.scene, roots);
    }
    freezePreview() {
        return freezePreview(this.stage);
    }
    get residentPosition(): GroundPoint | undefined {
        if (this.stage.resident?.root.visible) {
            const { x, z } = this.stage.resident.root.position;
            return { x, z };
        }
    }

    get nearResident() {
        return this.stage.nearResident;
    }
    get marketReady() {
        return this.stage.resident?.delivered === true;
    }

    hitsCompanion(point: GroundPoint, visitor: string) {
        const actor = this.stage.objects.get(visitor);
        return !!actor && this.stage.playing &&
            hitsVisibleActor(castRay(this.stage, point), this.stage.scene, actor.root);
    }

    hitsResident(point: GroundPoint) {
        return this.stage.resident?.hitsActor(castRay(this.stage, point), this.stage.scene) ?? false;
    }

    greetCompanion(id: string, reaction: CompanionGesture['reaction']) {
        return greetCompanion(this.stage, id, reaction);
    }
    noticeInventions(id: string, options: Attention & { neighbours: readonly string[]; }) {
        return noticeInventions(this.stage, id, options);
    }
    neighbourToy(pair: Neighbours) {
        return neighbourToy(this.stage, pair);
    }
    introduceFriends(gesture: Omit<CompanionGesture, 'start'>, finish: () => void) {
        const stage = this.stage;
        const atHome = !!gesture.answer && stage.cabins.has(gesture.answer.id);
        const meeting = { ...gesture, atHome, start: stage.lastPlay?.tick ?? 0, finish };
        stage.meeting = meeting;
        return () => {
            if (stage.meeting === meeting) {
                stage.meeting = undefined;
            }
        };
    }
    plantGarden(item: WorldObject, growth: GrowthStage, cabin: boolean) {
        return plantGarden(this.stage, item, { growth, cabin });
    }
    placeCompanionHome(item: WorldObject, design: CompanionHouse, away = false) {
        return placeCompanionHome(this.stage, item, { design, away });
    }
    dressExplorer(design: Explorer) {
        this.stage.avatars.dress(design);
    }
    showWildlife(enabled: boolean) {
        return showWildlife(this.stage, enabled);
    }
    meetResident(world: FjordWorld | undefined, borrowedVersion?: string) {
        return meetResident(this.stage, world, borrowedVersion);
    }
    play(frame: PlayFrame, elapsed: number, options: FjordScene.PlayOptions = {}) {
        if (this.stage.disposed) {
            return;
        }
        this.stage.graphics.frame(elapsed);
        const { meeting } = this.stage;
        if (meeting && (frame.tick < meeting.start || frame.tick >= meeting.start + meetingTicks)) {
            this.stage.meeting = undefined;
            meeting.finish();
        }
        play(this.stage, frame, options);
    }
    get photoWeather() {
        return this.stage.playing && this.stage.terrain && !cameraDepth(this.stage.terrain, this.stage.camera.position)
            ? this.stage.terrain
            : undefined;
    }
    drawPhoto(photo: Photo = {}) {
        return drawPhoto(this.stage, photo);
    }
    draw(weatherOffset = 0) {
        return this.stage.draw(weatherOffset);
    }
    dispose() {
        return this.stage.dispose();
    }
}
