import * as THREE from 'three';

import { ThreeRigidModels } from '../../../../../packages/game-assets/three/three-rigid-models.ts';

import { fantasyDestination } from '../../games/fantasy/destination.ts';
import type { PartTool } from '../../parts/part-selection.ts';
import type { PlayFrame } from '../../play/solo-play.ts';
import { nearClip, verticalFovDegrees } from '../../play/visibility.ts';
import type { Terrain } from '../../terrain/landscapes.ts';
import { hasShellBank } from '../../terrain/shell-bank.ts';
import { groundLevel } from '../../terrain/voxel-world.ts';
import { coveWaterDepth, coveWaterLevel } from '../../world/cove.ts';
import type { GroundPoint, WorldObject } from '../../world/fjord-world.ts';
import { computeFootprint } from '../../world/geometry/footprint.ts';
import { coveFloor } from '../../world/geometry/placement-bounds.ts';
import { BuildCamera } from '../camera/build-camera.ts';
import type { CompanionGesture } from '../companions/companion-reaction.ts';
import type { CabinVisit } from '../companions/homes/cabin-visit.ts';
import type { InventionInterest } from '../companions/invention-interest.ts';
import { CreationMesh } from '../creations/creation-mesh.ts';
import { disposeTree } from '../dispose-tree.ts';
import { BuildMarkers } from '../editing/build-markers.ts';
import { loadCreationModels } from '../editing/display-creations.ts';
import { PlacementMotion } from '../editing/placement-motion.ts';
import { Workshop } from '../editing/workshop.ts';
import { DrawingAvatar } from '../explorer/drawing-avatar.ts';
import { FacePreview } from '../face/face-preview.ts';
import type { GardenPlant } from '../garden-plant.ts';
import { observePower, type GraphicsQuality } from '../graphics-quality.ts';
import { ContactShadows } from '../landscape/contact-shadows.ts';
import type { CoveShore } from '../landscape/cove/add-shore.ts';
import { splitRock } from '../landscape/cove/shell-cove.ts';
import type { ShoreLife } from '../landscape/cove/shore-life.ts';
import { createLandscape } from '../landscape/create-landscape.ts';
import type { Daylight } from '../landscape/daylight.ts';
import { FogLamps } from '../landscape/fog-lamps.ts';
import type { HighlandWind } from '../landscape/highland-wind.ts';
import { ChimneySmoke } from '../landscape/landmarks/chimney-smoke.ts';
import { LandmarkSkyline } from '../landscape/landmarks/landmark-skyline.ts';
import { LandscapeEffects } from '../landscape/landscape-effects.ts';
import { LostLighthouse } from '../landscape/lost-lighthouse.ts';
import { alpinePack, readAlpinePack } from '../landscape/meadow/alpine-pack.ts';
import { Meadow } from '../landscape/meadow/meadow.ts';
import { Precipitation } from '../landscape/precipitation.ts';
import type { RainPath } from '../landscape/rain-path.ts';
import { TerrainMesh } from '../landscape/terrain-mesh.ts';
import type { VillageShore } from '../landscape/village-shore.ts';
import { modelSource } from '../model-source.ts';
import { PlayerAvatars } from '../player-avatars.ts';
import { ResidentEncounter } from '../residents/resident-encounter.ts';
import { SwimEffects } from '../swim-effects.ts';
import { SurfaceAtlas } from '../voxel-mesh.ts';
import { Wildlife } from '../wildlife/wildlife.ts';
import { WorldEffectDisplay } from '../world-effect/world-effect-display.ts';

import { drawFrame } from './draw-frame.ts';
export interface ScenePreview {
    readonly soloPlacement?: boolean;
    readonly ghosts: readonly string[];
    readonly invalid: boolean;
    readonly isolated: boolean;
    readonly multi?: readonly string[];
}

function createDefaultModels() {
    return new ThreeRigidModels({
        ...modelSource,
        async fetch(url, init) {
            if (alpinePack && url === modelSource.baseUrl + alpinePack.file) {
                return await readAlpinePack() ?? new Response(null, { status: 503 });
            }
            return globalThis.fetch(url, init);
        }
    });
}
export class SceneStage {
    wind?: HighlandWind;
    village?: VillageShore;
    shoreLife?: ShoreLife;
    lighthouse?: LostLighthouse;
    resident?: ResidentEncounter;
    lastPlay?: PlayFrame;
    playFocus?: string;
    walker?: GroundPoint;

    readonly models: ThreeRigidModels;
    facePreview?: FacePreview;
    preview: ScenePreview | false = false;
    terrain?: Terrain;
    destination: ReturnType<typeof fantasyDestination>;
    chunks?: TerrainMesh;
    readonly meadow: Meadow;
    readonly wildlife: Wildlife;
    wildlifeEnabled = false;
    readonly skyline: LandmarkSkyline;
    readonly brush = new THREE.Box3Helper(new THREE.Box3(), 0x60edc3);
    pendingChunk = 0;
    readonly lamps = new FogLamps();
    readonly worldEffect = new WorldEffectDisplay(this.lamps);
    readonly renderer: THREE.WebGLRenderer;
    readonly scene = new THREE.Scene();
    readonly smoke = new ChimneySmoke(this.scene);
    readonly daylight: Daylight;
    readonly shore: CoveShore;
    surveySeconds = 0;
    readonly camera = new THREE.PerspectiveCamera(verticalFovDegrees, 1, nearClip, 300);
    readonly contacts = new ContactShadows();
    private placementRock?: THREE.InstancedMesh;
    readonly placementMotion = new PlacementMotion();
    readonly footprints = new THREE.Group();
    readonly selection = new THREE.Box3Helper(new THREE.Box3(), 0x50ffd2);
    readonly avatars = new PlayerAvatars(disposeTree, (item) => {
        const avatar = new DrawingAvatar(item, this.atlas.material);
        loadCreationModels(this, avatar.creation);
        return avatar;
    });
    readonly water = new SwimEffects(this.scene);
    readonly weather = new Precipitation(this.scene);
    readonly markers = new BuildMarkers();
    readonly garden = new Set<GardenPlant>();
    rainPath?: RainPath;
    readonly cabins = new Map<string, CabinVisit>();
    readonly objects = new Map<string, CreationMesh>();
    readonly atlas = new SurfaceAtlas();
    animatedPaint = false;
    previewTimer?: ReturnType<typeof setTimeout>;
    playTime = 0;
    readonly build = new BuildCamera(this.camera);
    workshop?: Workshop;
    playing = false;
    animation = 0;
    settle?: () => void;
    onView?: () => void;
    onTerrainReady?: (terrain: Terrain) => void;
    get lens() {
        return this.playing ? this.camera : this.build.camera;
    }
    level = -1;
    readonly graphics: GraphicsQuality;
    effects?: LandscapeEffects;
    stopPower?: () => void;
    readonly refresh = () => this.draw();
    disposed = false;
    readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    partTool?: PartTool;
    greeting?: CompanionGesture;
    interest?: InventionInterest;
    meeting?: CompanionGesture & { readonly atHome: boolean; readonly finish: () => void; };
    link?: { from: WorldObject; to: WorldObject; overlay: SVGSVGElement; };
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
            this.scene.add(
                this.markers,
                this.placementMotion.arrow,
                this.footprints,
                this.selection,
                this.avatars,
                this.brush
            );
            this.brush.visible = false;
            this.resize();
        }
        catch (error) {
            this.dispose();
            throw error;
        }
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
    showPlacementRock(soloPlacement: boolean) {
        if (soloPlacement && hasShellBank(this.terrain, this.objects.values())) {
            if (!this.placementRock) {
                this.placementRock = splitRock();
                this.scene.add(this.placementRock);
            }
            this.placementRock.visible = true;
        }
        else if (this.placementRock) {
            this.placementRock.removeFromParent();
            disposeTree(this.placementRock);
            this.placementRock = undefined;
        }
    }

    showSelection(entry: CreationMesh, invalid: boolean) {
        this.selection.visible = true;
        this.selection.box.copy(entry.drawingBounds()).expandByScalar(0.025);
        if (this.selection.material instanceof THREE.LineBasicMaterial) {
            this.selection.material.color.setHex(invalid ? 0xff523e : 0x50ffd2);
        }
    }

    surface(point: GroundPoint) {
        return this.terrain ? groundLevel(this.terrain, point) : coveWaterDepth(point, 0, 0) ? coveWaterLevel : 0;
    }
    base(item: WorldObject) {
        const floor = this.terrain ? groundLevel(this.terrain, item) : coveFloor(item, computeFootprint(item));
        const preview = this.preview;
        if (item.swim && preview && !preview.invalid && !preview.isolated && preview.ghosts.includes(item.id)) {
            const mesh = this.objects.get(item.id);
            if (mesh) {
                return floor - mesh.bodyHeight - (item.swim.homeDepth ?? .12);
            }
        }
        return floor + (item.height ?? 0);
    }
    get nearResident() {
        return this.resident?.near ?? false;
    }

    draw(weatherOffset = 0) {
        drawFrame(this, weatherOffset);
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
        clearTimeout(this.previewTimer);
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
        this.avatars.show([]);
        disposeTree(this.scene, this.atlas.material.map);
        this.atlas.material.dispose();
        this.objects.clear();
        this.renderer.dispose();
    }
}
