import * as THREE from 'three';

import { parseRigidModel, ThreeRigidModels } from '../../../../packages/game-assets/three/three-rigid-models.ts';

import type { SceneHit } from '../drawing/extrusion.ts';
import { fantasyDestination } from '../games/fantasy/destination.ts';
import type { PartTool } from '../parts/part-selection.ts';
import type { PlayFrame } from '../play/solo-play.ts';
import { nearClip, verticalFovDegrees } from '../play/visibility.ts';
import type { Terrain } from '../terrain/landscapes.ts';
import { cameraDepth } from '../terrain/swimming-water.ts';
import type { TerrainTool } from '../terrain/terrain-editor.tsx';
import { groundLevel } from '../terrain/voxel-world.ts';
import type { CompanionHouse } from '../world/companion-choice.ts';
import { SPAWN } from '../world/cove.ts';
import type {
    FjordWorld,
    GroundPoint,
    WorldObject
} from '../world/fjord-world.ts';
import { computeFootprint } from '../world/footprint.ts';
import { BuildCamera, type CameraView } from './build-camera.ts';
import { BuildMarkers, type BuildMarker } from './build-markers.ts';
import { firstPersonRadius } from './camera-fit.ts';
import { cabinScale, createCompanionHouse } from './companion-house.ts';
import { reactionAtTick, type CompanionGesture } from './companion-reaction.ts';
import { CreationMesh } from './creation-mesh.ts';
import { disposeTree } from './dispose-tree.ts';
import { FacePreview } from './face/face-preview.ts';
import { observePower, type GraphicsQuality } from './graphics-quality.ts';
import type { CoveShore } from './landscape/add-shore.ts';
import { ContactShadows } from './landscape/contact-shadows.ts';
import { createLandscape } from './landscape/create-landscape.ts';
import type { Daylight } from './landscape/daylight.ts';
import { FogLamps } from './landscape/fog-lamps.ts';
import { ChimneySmoke } from './landscape/landmarks/chimney-smoke.ts';
import { LandmarkSkyline } from './landscape/landmarks/landmark-skyline.ts';
import { LandscapeEffects } from './landscape/landscape-effects.ts';
import { LostLighthouse } from './landscape/lost-lighthouse.ts';
import { alpinePack, readAlpinePack } from './landscape/meadow/alpine-pack.ts';
import { Meadow, MeadowBatch } from './landscape/meadow/meadow.ts';
import { Precipitation } from './landscape/precipitation.ts';
import { resolveWalkerFeet } from './landscape/weather-surfaces/snow-tracks.ts';
import { PlayerAvatars, visiblePlayers } from './player-avatars.ts';
import { renderFocusedPhoto, type PhotoFocus } from './render-focused-photo.ts';
import { ResidentEncounter } from './residents/resident-encounter.ts';
import { SwimEffects } from './swim-effects.ts';
import { TerrainMesh } from './terrain-mesh.ts';
import { SurfaceAtlas } from './voxel-mesh.ts';
import { Wildlife } from './wildlife/wildlife.ts';
import { Workshop } from './workshop.ts';
import { WorldEffectDisplay } from './world-effect/world-effect-display.ts';

interface WeatherView {
    readonly center: THREE.Vector3;
    readonly seconds: number;
    readonly level: number;
    readonly reduced: boolean;
    readonly depth: number;
}

interface ScenePreview {
    readonly ghosts: readonly string[];
    readonly invalid: boolean;
    readonly isolated: boolean;
    readonly multi?: readonly string[];
}

function createDefaultModels() {
    return new ThreeRigidModels({
        files: import.meta.env.GAME_ASSET_FILES ?? {},
        baseUrl: import.meta.env.BASE_URL,
        async fetch(url, init) {
            if (alpinePack && url === import.meta.env.BASE_URL + alpinePack.file) {
                return await readAlpinePack() ?? new Response(null, { status: 503 });
            }
            return globalThis.fetch(url, init);
        },
        parse: parseRigidModel
    });
}

export namespace FjordScene {
    export interface PlayOptions {
        readonly focus?: string;
        readonly walker?: GroundPoint;
    }
}
export class FjordScene {
    private lighthouse?: LostLighthouse;
    private resident?: ResidentEncounter;
    private lastPlay?: PlayFrame;
    private playFocus?: string;
    private walker?: GroundPoint;

    private readonly models: ThreeRigidModels;
    private facePreview?: FacePreview;
    private preview: ScenePreview | false = false;
    private terrain?: Terrain;
    private destination: ReturnType<typeof fantasyDestination>;
    private chunks?: TerrainMesh;
    private readonly meadow: Meadow;
    private readonly wildlife: Wildlife;
    private wildlifeEnabled = false;
    private readonly skyline: LandmarkSkyline;
    private readonly brush = new THREE.Box3Helper(new THREE.Box3(), 0x60edc3);
    private pendingChunk = 0;
    private readonly lamps = new FogLamps();
    private readonly worldEffect = new WorldEffectDisplay(this.lamps);
    private readonly renderer: THREE.WebGLRenderer;
    private readonly scene = new THREE.Scene();
    private readonly smoke = new ChimneySmoke(this.scene);
    private readonly daylight: Daylight;
    private readonly shore: CoveShore;
    private surveySeconds = 0;
    private readonly camera = new THREE.PerspectiveCamera(verticalFovDegrees, 1, nearClip, 300);
    private readonly contacts = new ContactShadows();
    private readonly footprints = new THREE.Group();
    private readonly selection = new THREE.Box3Helper(new THREE.Box3(), 0x50ffd2);
    private readonly avatars = new PlayerAvatars(disposeTree);
    readonly water = new SwimEffects(this.scene);
    private readonly weather = new Precipitation(this.scene);
    private readonly markers = new BuildMarkers();
    private readonly objects = new Map<string, CreationMesh>();
    private readonly atlas = new SurfaceAtlas();
    private animatedPaint = false;
    private paintTimer?: ReturnType<typeof setTimeout>;
    private playTime = 0;
    private readonly build = new BuildCamera(this.camera);
    private workshop?: Workshop;
    private playing = false;
    private animation = 0;
    private settle?: () => void;
    onView?: () => void;
    onTerrainReady?: (terrain: Terrain) => void;
    get view() {
        return this.build.view;
    }
    get angles() {
        return this.build.angles;
    }
    private get lens() {
        return this.playing ? this.camera : this.build.camera;
    }
    private level = -1;
    private readonly graphics: GraphicsQuality;
    private effects?: LandscapeEffects;
    private stopPower?: () => void;
    private readonly refresh = () => this.draw();
    private disposed = false;
    private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    constructor(canvas: HTMLCanvasElement, graphics: GraphicsQuality, models = createDefaultModels()) {
        this.models = models;
        this.graphics = graphics;
        this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
        try {
            const landscape = createLandscape(this.scene);
            this.daylight = landscape.daylight;
            this.shore = landscape.shore;
            this.skyline = new LandmarkSkyline(models, this.refresh);
            this.scene.add(this.skyline.root, this.lamps, this.worldEffect);
            this.meadow = new Meadow(this.daylight, models, this.refresh);
            this.wildlife = new Wildlife(models, this.refresh);
            this.scene.add(this.meadow.root, this.contacts, this.wildlife.root);
            this.effects = new LandscapeEffects(this.scene);
            this.stopPower = observePower(graphics, this.refresh);
            this.reducedMotion.addEventListener('change', this.refresh);
            this.scene.add(this.markers, this.footprints, this.selection, this.avatars, this.brush);
            this.brush.visible = false;
            this.resize();
        }
        catch (error) {
            this.dispose();
            throw error;
        }
    }
    environment(terrain?: Terrain, tool?: TerrainTool, game?: FjordWorld['game']) {
        this.destination = fantasyDestination(game);
        this.finishMotion();
        const beacon = terrain && game?.quest &&
            game.objectives.some((goal) => goal.kind === 'Deliver' && goal.object === 'lighthouse');
        if (beacon && !this.lighthouse) {
            this.lighthouse = new LostLighthouse(this.models, this.refresh);
            this.scene.add(this.lighthouse.root);
        }
        else if (!beacon && this.lighthouse) {
            this.lighthouse.dispose();
            this.lighthouse = undefined;
        }
        if (this.workshop) {
            this.workshop.visible = false;
        }
        this.terrain = terrain;
        this.wildlife.reset();
        this.meadow.open(terrain, game?.spawn ?? SPAWN);
        void this.skyline.open(game?.quest ? undefined : terrain);
        this.lastPlay = undefined;
        this.level = -1;
        for (const child of this.scene.children) {
            if (child instanceof THREE.Mesh) {
                child.visible = !terrain;
            }
        }
        this.contacts.visible = false;
        this.surveySeconds = 0;
        this.scene.background = this.daylight.sky;
        this.scene.fog = this.daylight.fog;
        this.brush.visible = !!terrain && !!tool;
        if (terrain) {
            if (!this.chunks) {
                this.chunks = new TerrainMesh();
                this.scene.add(this.chunks);
            }
            if (tool) {
                const { x, y, z } = tool.center;
                const radius = tool.radius;
                const height = tool.mode === 'Dig' || tool.mode === 'Place' ? y : groundLevel(terrain, tool.center);
                this.brush.box.min.set(x - radius, height, z - radius);
                this.brush.box.max.set(x + radius + 1, height + 1, z + radius + 1);
            }
            this.stream(this.build.center);
        }
        else {
            this.chunks?.dispose();
            this.chunks = undefined;
        }
    }
    private stream(point: GroundPoint) {
        if (!this.terrain || !this.chunks) {
            return;
        }
        // Build raycasts use the resident terrain, so changing quality must not shrink its pick surface.
        const radius = this.playing && this.renderer.getPixelRatio() < 0.9 ? 2 : 3;
        this.chunks.update(this.terrain, point, radius);
        this.scheduleChunk();
    }
    private scheduleChunk() {
        if (!this.pendingChunk) {
            this.pendingChunk = requestAnimationFrame(() => {
                this.pendingChunk = 0;
                if (this.chunks?.buildNext()) {
                    this.level = -1;
                    // The designer covers incomplete terrain with an illustration until the last chunk.
                    if (!this.onTerrainReady) {
                        this.draw();
                    }
                    this.scheduleChunk();
                }
                else if (this.terrain && this.onTerrainReady) {
                    this.draw();
                    this.onTerrainReady(this.terrain);
                }
            });
        }
    }
    get aspect() {
        return this.camera.aspect;
    }
    resize() {
        const { clientWidth, clientHeight } = this.renderer.domElement;
        if (!clientWidth || !clientHeight) {
            return;
        }
        this.renderer.setSize(clientWidth, clientHeight, false);
        this.camera.aspect = clientWidth / clientHeight;
        this.camera.updateProjectionMatrix();
        if (!this.playing) {
            this.build.resize();
        }
    }
    partTool?: PartTool;
    show(objects: readonly WorldObject[], selected: string, preview: ScenePreview | false) {
        this.preview = preview;
        this.worldEffect.reset();
        this.lamps.reset();
        this.markers.show([], this.objects);
        this.avatars.show([]);
        this.meadow.reserve(objects);
        this.wildlife.reserve(objects);
        this.skyline.reserve(objects);
        this.water.show(objects, this.terrain);
        this.animatedPaint = false;
        this.removeOutdated(objects);
        this.selection.visible = false;
        let count = 0;
        for (const child of this.footprints.children) {
            child.visible = false;
        }
        for (const item of objects) {
            const entry = this.objects.get(item.id) ?? this.add(item);
            const placing = preview && preview.ghosts.includes(item.id);
            const mesh = entry.root;
            mesh.position.set(item.x, preview && preview.isolated ? 0 : this.base(item), item.z);
            if (this.lighthouse && item.id === 'lighthouse') {
                this.lighthouse.root.position.copy(mesh.position);
                this.lighthouse.root.position.z -= 4;
                this.lighthouse.play({ powered: false, tick: 0, reduced: true, level: this.graphics.level });
            }
            if (placing && item.height) {
                this.projectShadow(count++, item, mesh.position.y - item.height);
            }
            this.showCreation(entry, placing);
            if (selected === item.id) {
                this.showSelection(entry, preview && preview.invalid);
            }
        }
        this.smoke.show(this.objects.values());
    }

    private removeOutdated(objects: readonly WorldObject[]) {
        const current = new Map(objects.map((item) => [item.id, item]));
        for (const [id, entry] of this.objects) {
            const tool = this.partTool?.object === id ? this.partTool : undefined;
            if (
                entry.item !== current.get(id) || entry.tool?.blocks !== tool?.blocks ||
                entry.tool?.isolate !== tool?.isolate || entry.tool?.part !== tool?.part
            ) {
                entry.dispose();
                this.objects.delete(id);
            }
        }
    }

    private showCreation(entry: CreationMesh, placing: boolean) {
        const { item, root: mesh } = entry;
        const { preview } = this;
        for (const { surface } of entry.pieces) {
            this.animatedPaint ||= surface.animated;
            const material = surface.mesh.material;
            material.transparent = placing || surface.translucent;
            material.opacity = placing ? 0.62 : 1;
        }
        mesh.rotation.set(0, item.turns * Math.PI / 2, 0);
        mesh.visible = true;
        entry.build(this.partTool?.object === item.id ? this.partTool : undefined);
        if (preview && (preview.multi?.includes(item.id) || placing)) {
            for (const { surface } of entry.pieces) {
                surface.mesh.material.emissive.setHex(preview.invalid ? 0x902010 : 0x12654d);
            }
        }
        mesh.updateMatrixWorld();
    }

    showPointers(markers: readonly BuildMarker[]) {
        if (this.disposed || this.playing || this.preview) {
            return 0;
        }
        const count = this.markers.show(markers, this.objects);
        this.draw();
        return count;
    }

    private projectShadow(index: number, item: WorldObject, floor: number) {
        let shadow = this.footprints.children[index];
        if (!shadow) {
            shadow = new THREE.Mesh(
                new THREE.PlaneGeometry(1, 1),
                new THREE.MeshBasicMaterial({
                    color: 0x09192a,
                    transparent: true,
                    opacity: .43,
                    depthWrite: false
                })
            );
            shadow.name = 'Placement shadow';
            this.footprints.add(shadow);
        }
        const box = computeFootprint(item);
        shadow.visible = true;
        shadow.position.set(item.x, floor + .025, item.z);
        shadow.rotation.set(-Math.PI / 2, box.yaw, 0, 'YXZ');
        shadow.scale.set(box.width, box.depth, 1);
    }
    private showSelection(entry: CreationMesh, invalid: boolean) {
        this.selection.visible = true;
        this.selection.box.copy(entry.drawingBounds()).expandByScalar(0.025);
        if (this.selection.material instanceof THREE.LineBasicMaterial) {
            this.selection.material.color.setHex(invalid ? 0xff523e : 0x50ffd2);
        }
    }

    private add(item: WorldObject) {
        const entry = new CreationMesh(
            item,
            this.atlas.material,
            this.partTool?.object === item.id ? this.partTool : undefined
        );
        this.scene.add(entry.root);
        this.level = -1;
        this.objects.set(item.id, entry);
        void entry.face?.load(this.models, this.refresh);
        void entry.fin?.load(this.models, this.refresh);
        void entry.travel?.load(this.models, this.refresh);
        return entry;
    }
    private base(item: WorldObject) {
        return (this.terrain ? groundLevel(this.terrain, item) : 0) + (item.height ?? 0);
    }
    edit(options: Omit<BuildCamera.Workspace, 'companions'> & { companions?: readonly WorldObject[]; }) {
        this.contacts.visible = false;
        this.playing = false;
        this.smoke.reset();
        this.worldEffect.reset();
        this.lamps.reset();
        this.lastPlay = undefined;
        const { item, mode } = options;
        const floor = item && mode !== 'Create' ? this.base(item) : 0;
        const opened = this.build.open({
            ...options,
            floor,
            companions: options.companions?.map((member) => ({ item: member, floor: this.base(member) }))
        });
        if (mode === 'Create' && item) {
            if (!this.workshop) {
                this.workshop = new Workshop();
                this.scene.add(this.workshop);
            }
            for (const node of this.scene.children) {
                if (node instanceof THREE.Mesh) {
                    node.visible = false;
                }
            }
            this.selection.visible = false;
            this.scene.background = this.workshop.sky;
            this.scene.fog = null;
            this.workshop.frame(item);
            const mesh = this.objects.get(item.id)?.root;
            if (opened === 'fresh' && mesh) {
                this.animate(800, (progress) => {
                    mesh.scale.z = (item.scale ?? 1) * Math.max(0.015, progress);
                    this.build.reveal(progress);
                });
            }
        }
        this.stream(this.build.center);
        if (opened !== 'fresh' || mode !== 'Create') {
            this.draw();
        }
        return opened;
    }

    finishMotion() {
        cancelAnimationFrame(this.animation);
        this.settle?.();
        this.settle = undefined;
    }

    private animate(duration: number, apply: (progress: number) => void) {
        this.finishMotion();
        const start = performance.now();
        const frame = (time: number) => {
            const t = this.reducedMotion.matches ? 1 : Math.min(1, Math.max(0, time - start) / duration);
            apply(t * t * (3 - 2 * t));
            this.draw();
            if (t < 1) {
                this.animation = requestAnimationFrame(frame);
            }
            else {
                this.settle = undefined;
            }
        };
        this.settle = () => frame(start + duration);
        frame(start);
    }
    snap(view: CameraView) {
        this.animate(300, (progress) => this.build.snap(view, progress));
    }
    focus(item: WorldObject | undefined) {
        this.finishMotion();
        this.build.focus(item, item && this.scene.background !== this.workshop?.sky ? this.base(item) : 0);
        this.stream(this.build.center);
        this.scene.fog = item && this.scene.background !== this.workshop?.sky ? this.daylight.fog : null;
        this.draw();
    }
    startFacePreview(item: WorldObject) {
        this.facePreview?.dispose();
        this.environment();
        this.playing = true;
        this.show([item], '', false);
        this.scene.background = new THREE.Color(0x304962);
        this.scene.fog = null;
        for (const child of this.scene.children) {
            if (child instanceof THREE.Mesh) {
                child.visible = false;
            }
        }
        const preview = new FacePreview(this.objects.get(item.id)!, this.camera);
        this.facePreview = preview;
        this.scene.add(preview.visitor);
        return (seconds: number) => {
            this.playTime = preview.advance(seconds, this.reducedMotion.matches);
            this.draw();
        };
    }
    previewTime(seconds: number) {
        this.surveySeconds = seconds;
        this.draw();
    }
    survey(point: GroundPoint) {
        const height = this.terrain ? groundLevel(this.terrain, point) : 0;
        this.build.center.set(point.x, Math.max(0, height) * .6, point.z);
        this.orbit(0, 0, 1);
    }
    orbit(horizontal: number, vertical: number, zoom: number) {
        this.finishMotion();
        this.build.orbit(horizontal, vertical, zoom);
        this.stream(this.build.center);
        this.draw();
    }
    pinch(dx: number, dy: number, zoom: number) {
        this.finishMotion();
        this.build.pan(dx, dy, this.renderer.domElement.clientHeight);
        this.orbit(0, 0, zoom);
    }
    private ray(point: GroundPoint) {
        const rect = this.renderer.domElement.getBoundingClientRect();
        const ray = new THREE.Raycaster();
        ray.setFromCamera(
            new THREE.Vector2((point.x - rect.left) / rect.width * 2 - 1, 1 - (point.z - rect.top) / rect.height * 2),
            this.lens
        );
        return ray;
    }
    inRectangle(rect: DOMRect) {
        const canvas = this.renderer.domElement.getBoundingClientRect();
        const ids: string[] = [];
        for (const [id, entry] of this.objects) {
            const center = entry.drawingBounds().getCenter(new THREE.Vector3()).project(this.lens);
            const x = canvas.left + (center.x + 1) * canvas.width / 2;
            const y = canvas.top + (1 - center.y) * canvas.height / 2;
            if (Math.abs(center.z) <= 1 && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
                ids.push(id);
            }
        }
        return ids;
    }
    placement(point: GroundPoint, pending: WorldObject, grid: boolean) {
        this.build.releaseFrame();
        const ray = this.ray(point);
        const owners = new Map<THREE.Object3D, CreationMesh>();
        for (const entry of this.objects.values()) {
            if (entry.item.id === pending.id || (pending.group && entry.item.group === pending.group)) {
                continue;
            }
            for (const { surface } of entry.pieces) {
                owners.set(surface.mesh, entry);
            }
        }
        const hit = ray.intersectObjects([...owners.keys()], false)[0];
        const ground = hit ? { x: hit.point.x, z: hit.point.z } : this.ground(point);
        if (!ground) {
            return;
        }
        const unit = grid ? 1 : 10;
        const x = Math.round(ground.x * unit) / unit, z = Math.round(ground.z * unit) / unit;
        if (!hit) {
            return { ...pending, x, z };
        }
        const level = this.terrain ? groundLevel(this.terrain, { x, z }) : 0;
        const top = owners.get(hit.object)!.drawingBounds().max.y;
        return { ...pending, x, z, height: Math.min(64, Math.max(0, Math.round((top - level) * 1000) / 1000)) };
    }
    ground(point: GroundPoint): GroundPoint | undefined {
        if (this.chunks) {
            const hit = this.ray(point).intersectObjects(this.chunks.children)[0];
            if (hit) {
                return { x: hit.point.x, z: hit.point.z };
            }
        }
        const hit = this.ray(point).ray.intersectPlane(
            new THREE.Plane(new THREE.Vector3(0, 1, 0)),
            new THREE.Vector3()
        );
        if (hit) {
            return { x: Math.round(hit.x * 10) / 10, z: Math.round(hit.z * 10) / 10 };
        }
    }
    pick(point: GroundPoint): SceneHit | undefined {
        const ray = this.ray(point);
        let distance = Infinity;
        let result: SceneHit | undefined;
        for (const [id, entry] of this.objects) {
            for (const { surface } of entry.pieces) {
                const hit = ray.intersectObject(surface.mesh, false)[0];
                if (!hit || hit.faceIndex == null || hit.distance >= distance) {
                    continue;
                }
                distance = hit.distance;
                const code = surface.faces[Math.floor(hit.faceIndex / 2)];
                result = { id, block: Math.floor(code / 6), face: code % 6 };
            }
        }
        return result;
    }
    // Hold a complete foreground when an ability demo is paused, including after a resize.
    freezePreview() {
        if (!this.pendingChunk) {
            return;
        }
        cancelAnimationFrame(this.pendingChunk);
        this.pendingChunk = 0;
        for (let i = 0; i < 9; i++) {
            this.chunks?.buildNext();
        }
        this.level = -1;
        this.draw();
    }

    get residentPosition(): GroundPoint | undefined {
        if (this.resident?.root.visible) {
            const { x, z } = this.resident.root.position;
            return { x, z };
        }
    }

    get nearResident() {
        return this.resident?.near ?? false;
    }

    hitsResident(point: GroundPoint) {
        return this.resident?.hitsActor(this.ray(point), this.scene) ?? false;
    }

    private greeting?: CompanionGesture;
    greetCompanion(id: string, reaction: CompanionGesture['reaction']) {
        this.greeting = { id, reaction, start: this.lastPlay?.tick ?? 0 };
        return () => {
            this.greeting = undefined;
        };
    }

    placeCompanionHome(item: WorldObject, design: CompanionHouse) {
        const house = createCompanionHouse(design);
        house.position.set(item.x, (this.terrain ? groundLevel(this.terrain, item) : 0) + .01, item.z);
        house.scale.setScalar(cabinScale);
        house.rotation.y = item.turns * Math.PI / 2;
        this.scene.add(house);
        const roof = new THREE.Box3().setFromObject(house);
        this.weather.shelter.home = roof;
        this.lamps.lightHome(house);
        this.level = -1;
        return () => {
            if (this.weather.shelter.home === roof) {
                this.weather.shelter.home = undefined;
            }
            house.removeFromParent();
            if (!this.disposed) {
                disposeTree(house);
            }
        };
    }

    showWildlife(enabled: boolean) {
        this.wildlifeEnabled = enabled;
        if (this.lastPlay) {
            this.draw();
        }
    }

    meetResident(world: FjordWorld | undefined, borrowedVersion?: string) {
        this.resident?.dispose();
        this.resident = undefined;
        if (this.disposed) {
            return;
        }
        if (world) {
            const resident = new ResidentEncounter(world, borrowedVersion);
            this.resident = resident;
            this.scene.add(resident.root);
            if (this.graphics.level) {
                void resident.load(this.models, this.refresh);
            }
        }
        // Freeze suspends play frames, but visibility changes still apply to the photo.
        if (this.lastPlay) {
            this.drawPlay(this.lastPlay);
        }
    }

    play(frame: PlayFrame, elapsed: number, { focus, walker }: FjordScene.PlayOptions = {}) {
        if (this.disposed) {
            return;
        }
        this.graphics.frame(elapsed);
        const entering = !this.playing;
        this.playing = true;
        if (entering) {
            this.markers.show([], this.objects);
        }
        this.playTime = frame.tick / 60;
        this.scene.fog = this.daylight.fog;
        this.selection.visible = false;
        this.avatars.show(
            visiblePlayers(frame, frame.occupied ? this.objects.get(frame.occupied)?.deckHeight : undefined)
        );
        this.water.play(frame, this.graphics.level, this.reducedMotion.matches);
        const { x, y, z, yaw, pitch } = frame.camera;
        this.camera.position.set(x, y, z);
        this.stream(frame.camera);
        if (entering && this.chunks && frame.poses.some((pose) => this.objects.get(pose.id)?.item.swim)) {
            // Prime the shore and its immediate neighbours before displaying the player.
            for (let i = 0; i < 9; i++) {
                this.chunks.buildNext();
            }
            this.level = -1;
        }
        this.camera.rotation.set(pitch, yaw, frame.camera.roll ?? 0, 'YXZ');
        this.showPlayPoses(frame, focus);
        this.smoke.play(frame.tick, frame.camera, {
            workshop: this.destination === 'The Forgotten Valley' && frame.poses.some((pose) =>
                    pose.id === 'workshop' && pose.lit
                )
                ? this.objects.get('workshop')
                : undefined,
            terrain: this.terrain,
            level: this.graphics.level,
            reduced: this.reducedMotion.matches
        });
        this.worldEffect.draw(frame, {
            shore: this.terrain ? undefined : this.shore,
            terrain: this.terrain,
            level: this.graphics.level,
            reduced: this.reducedMotion.matches
        });
        this.playFocus = focus;
        this.contacts.draw(this.terrain, this.objects.values(), this.camera.position);
        this.walker = walker;
        this.lastPlay = frame;
        this.drawPlay(frame);
    }

    private drawPlay(frame: PlayFrame) {
        this.resident?.advance(
            frame,
            {
                walker: this.walker,
                reduced: this.reducedMotion.matches,
                level: this.graphics.level,
                night: this.daylight.night
            },
            this.objects
        );
        this.draw();
    }

    private showPlayPoses(frame: PlayFrame, focus: string | undefined) {
        for (const entry of this.objects.values()) {
            entry.root.visible = false;
        }
        this.lamps.reset();
        for (const pose of frame.poses) {
            const entry = this.objects.get(pose.id);
            if (!entry) {
                continue;
            }
            const mesh = entry.root;
            if (this.lighthouse && pose.id === 'sunstone' && frame.game?.inventory.includes('Sunstone')) {
                continue;
            }
            mesh.visible = entry.deckHeight !== undefined || pose.id !== frame.occupied ||
                Math.hypot(frame.camera.x - pose.x, frame.camera.z - pose.z) > firstPersonRadius;
            mesh.position.set(pose.x, pose.y, pose.z);
            mesh.rotation.set(pose.rx, pose.yaw, pose.rz, 'YXZ');
            if (this.greeting && !this.reducedMotion.matches) {
                const gesture = reactionAtTick(this.greeting, pose.id, frame.tick);
                if (gesture) {
                    mesh.position.y += gesture.lift;
                    mesh.rotation.y += gesture.turn;
                    mesh.rotation.z += gesture.tilt;
                    mesh.rotation.x += gesture.nod;
                }
            }
            entry.play(pose, frame.tick, this.reducedMotion.matches);
            if (this.lighthouse && pose.id === 'lighthouse') {
                this.lighthouse.play({
                    powered: pose.lit,
                    tick: frame.tick,
                    reduced: this.reducedMotion.matches,
                    level: this.graphics.level
                });
            }
            entry.face?.look(frame.camera, frame.tick, this.reducedMotion.matches);
            if (mesh.visible && focus === pose.id) {
                this.showSelection(entry, false);
            }
            if (pose.id === 'ride' && this.destination === 'The Enchanted Forest') {
                this.lamps.lightDrawing(pose, '#ffcb65');
            }
            else if (
                pose.id === 'ride' && this.destination === 'Dragon Island' && frame.game?.inventory.includes('Ember')
            ) {
                this.lamps.lightDrawing(pose, '#ff6220');
            }
            else if (pose.lit && !this.reducedMotion.matches) {
                this.lamps.lightDrawing(pose, entry.item.light);
            }
        }
    }

    link?: { from: WorldObject; to: WorldObject; overlay: SVGSVGElement; };
    private drawLink() {
        if (!this.link) {
            return;
        }
        const { from, to, overlay } = this.link;
        const { clientWidth, clientHeight } = this.renderer.domElement;
        const points = [from, to].map((item) => new THREE.Vector3(item.x, 1, item.z).project(this.lens));
        const line = overlay.querySelector('line')!;
        const labels = overlay.querySelectorAll('text');
        points.forEach((point, index) => {
            const x = (point.x + 1) * clientWidth / 2, y = (1 - point.y) * clientHeight / 2;
            line.setAttribute('x' + (index + 1), String(x));
            line.setAttribute('y' + (index + 1), String(y));
            labels[index].setAttribute('x', String(Math.min(clientWidth - 50, Math.max(50, x))));
            labels[index].setAttribute('y', String(y + (index ? -16 : 24)));
        });
    }
    private applyQuality(weatherOffset: number) {
        const level = this.graphics.level;
        const reduced = this.reducedMotion.matches;
        this.water.trails.configure(level, reduced);
        const cove = !this.facePreview && !this.terrain && this.scene.background !== this.workshop?.sky;
        this.effects?.configure(level, cove, reduced);
        this.effects?.animate(performance.now() / 1000);
        const center = this.playing ? this.camera.position : this.build.center;
        const depth = this.playing && this.terrain ? cameraDepth(this.terrain, center) : 0;
        this.daylight.illuminate(this.terrain, center, {
            seconds: this.playing ? this.playTime + weatherOffset : this.surveySeconds,
            skyVisible: !depth && this.lens === this.camera && this.scene.background === this.daylight.sky,
            reduced,
            level
        });
        const seconds = reduced ? 0 : this.playTime;
        this.lamps.illuminate(this.playing && !depth && this.terrain ? this.daylight.fog.density : 0);
        this.skyline.draw(
            this.playing && !depth && this.chunks
                ? { camera: this.camera.position, chunks: this.chunks.origins, seconds, level, reduced }
                : undefined
        );
        this.drawWeather({ center, seconds: seconds + weatherOffset, level, reduced, depth });
        if (this.chunks && this.terrain) {
            this.meadow.draw({ center, level, chunks: this.chunks.origins });
            this.chunks.lightWater(this.daylight, {
                deepBlue: this.destination === 'The Deep Blue',
                depth,
                seconds,
                level,
                clear: this.daylight.precipitation === 'Clear'
            });
        }
        this.drawWildlife(depth, level, reduced);
        if (this.level === level) {
            return;
        }
        this.level = level;
        const ratio = Math.min(devicePixelRatio, [.7, 1, 1.5, 2][level]);
        if (this.renderer.getPixelRatio() !== ratio) {
            this.renderer.setPixelRatio(ratio);
        }
        this.renderer.shadowMap.enabled = level >= 2;
        this.scene.traverse((node) => configureShadows(node, level));
    }
    private drawWildlife(depth: number, level: number, reduced: boolean) {
        const companion = this.greeting ? this.objects.get(this.greeting.id) : undefined;
        if (
            !this.lastPlay || !this.terrain || depth || this.nearResident ||
            (this.playFocus && this.playFocus !== companion?.item.id)
        ) {
            this.wildlife.reset();
            return;
        }
        if (!this.wildlifeEnabled) {
            this.wildlife.root.visible = false;
            return;
        }
        this.wildlife.draw({
            frame: this.lastPlay,
            terrain: this.terrain,
            night: this.daylight.night,
            flowers: this.meadow.flowers,
            companion,
            level,
            reduced
        });
    }
    private drawWeather({ center, seconds, level, reduced, depth }: WeatherView) {
        this.weather.draw(
            this.playing && !depth ? this.terrain : undefined,
            {
                center,
                seconds,
                level,
                reduced,
                sky: this.daylight.sky,
                tick: this.lastPlay?.tick ?? 0,
                weather: this.daylight.precipitation,
                walker: resolveWalkerFeet(this.lastPlay, this.walker),
                companion: this.greeting ? this.objects.get(this.greeting.id) : undefined
            },
            this.objects.values()
        );
    }
    get photoWeather() {
        return this.playing && this.terrain && !cameraDepth(this.terrain, this.camera.position)
            ? this.terrain
            : undefined;
    }
    drawPhoto(destination?: CanvasRenderingContext2D, weatherOffset = 0, focus?: PhotoFocus) {
        const visible = this.selection.visible;
        const markers = this.markers.visible;
        this.markers.visible = false;
        this.selection.visible = false;
        try {
            this.draw(weatherOffset);
            if (destination && focus && this.lens === this.camera) {
                renderFocusedPhoto({
                    camera: this.camera,
                    focus,
                    destination,
                    render: (sample) => {
                        this.renderer.render(this.scene, sample);
                        return this.renderer.domElement;
                    }
                });
            }
            else {
                destination?.drawImage(this.renderer.domElement, 0, 0);
            }
        }
        finally {
            this.selection.visible = visible;
            this.markers.visible = markers;
            if (weatherOffset || focus) {
                this.draw();
            }
        }
    }
    draw(weatherOffset = 0) {
        if (!this.disposed) {
            if (this.workshop) {
                this.workshop.visible = this.scene.background === this.workshop.sky &&
                    this.build.angles.elevation > 0.01;
            }
            if (this.animatedPaint) {
                this.atlas.animate(this.playing ? this.playTime : performance.now() / 1000, this.reducedMotion.matches);
                if (!this.playing && !this.reducedMotion.matches && !this.paintTimer) {
                    this.paintTimer = setTimeout(() => {
                        this.paintTimer = undefined;
                        if (!this.playing && this.animatedPaint) {
                            this.draw();
                        }
                    }, 125);
                }
            }
            this.applyQuality(weatherOffset);
            if (!this.playing && this.markers.children.length) {
                this.markers.fit(this.lens, this.renderer.domElement.clientHeight);
            }
            this.renderer.render(this.scene, this.lens);
            if (!this.playing) {
                this.onView?.();
            }
            this.drawLink();
        }
    }
    dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.skyline?.dispose();
        this.meadow?.dispose();
        this.wildlife?.dispose();
        this.lighthouse?.dispose();
        this.lastPlay = undefined;
        this.resident?.dispose();
        clearTimeout(this.paintTimer);
        cancelAnimationFrame(this.pendingChunk);
        cancelAnimationFrame(this.animation);
        this.stopPower?.();
        this.reducedMotion.removeEventListener('change', this.refresh);
        this.facePreview?.dispose();
        this.effects?.dispose();
        for (const node of this.scene.children) {
            if (node instanceof THREE.DirectionalLight) {
                node.shadow.dispose();
            }
        }
        this.build.flush();
        this.workshop?.sky.dispose();
        this.chunks?.dispose();
        for (const entry of this.objects.values()) {
            entry.dispose();
        }
        disposeTree(this.scene, this.atlas.material.map);
        this.avatars.clear();
        this.atlas.material.dispose();
        this.objects.clear();
        this.renderer.dispose();
    }
}

function configureShadows(node: THREE.Object3D, level: number) {
    if (node instanceof THREE.DirectionalLight) {
        node.castShadow = level >= 2;
        const shadow = node.shadow;
        const size = level === 3 ? 2048 : 1024;
        if (shadow.map && (level < 2 || shadow.mapSize.width !== size)) {
            shadow.map.dispose();
            shadow.map = null;
        }
        shadow.mapSize.set(size, size);
        shadow.normalBias = .03;
        Object.assign(shadow.camera, { left: -24, right: 24, bottom: -24, top: 24, near: .1, far: 110 });
        shadow.camera.updateProjectionMatrix();
    }
    if (node instanceof MeadowBatch) {
        return;
    }
    if (node instanceof THREE.Mesh && node.material instanceof THREE.MeshLambertMaterial) {
        // Water receives shadows without blocking light to the seabed.
        node.castShadow = level >= 2 && node.material.depthWrite;
        node.receiveShadow = level >= 2;
    }
}
