import * as THREE from 'three';

import { defaultExplorer, type Explorer } from '../controls/explorer/explorer.ts';
import type { GesturePose } from '../play/explorer-gesture.ts';
import type { PlayFrame } from '../play/solo-play.ts';
import { eyeHeight } from '../play/visibility.ts';
import { ExplorerModel } from './explorer/explorer-model.ts';
import { LandscapeBlocks } from './landscape/landscape-blocks.ts';

type ReleaseAvatar = (avatar: THREE.Object3D) => void;

const parkas = [0x1f9b99, 0xc64637, 0x4265b8, 0x8957aa, 0xd59522];
const wool = 0xfff1ce;
const leather = 0x613c32;
const navy = 0x253248;

export function visiblePlayers(frame: PlayFrame, deckHeight: number | undefined): PlayFrame['players'] {
    if (deckHeight === undefined) {
        return frame.players;
    }
    const platform = frame.poses.find((p) => p.id === frame.occupied);
    if (!platform || Math.hypot(frame.camera.x - platform.x, frame.camera.z - platform.z) < .5) {
        return frame.players;
    }
    return [...frame.players, {
        id: '@local-rider',
        x: platform.x,
        y: platform.y + deckHeight,
        z: platform.z,
        yaw: frame.camera.yaw
    }];
}
interface Presentation {
    readonly seconds: number;
    readonly reduced: boolean;
    readonly walking: boolean;
    readonly gesture?: GesturePose;
}

function isLocal(id: string, view?: Presentation) {
    return id === '@local-rider' || (id === 'solo' && !!view?.walking);
}

export class PlayerAvatars extends THREE.Group {
    private readonly release: ReleaseAvatar;

    private design = defaultExplorer;
    private movingUntil = 0;

    dress(design: Explorer) {
        if (design !== this.design) {
            this.design = design;
            for (const avatar of [...this.children]) {
                if (avatar instanceof ExplorerModel) {
                    this.remove(avatar);
                    this.release(avatar);
                }
            }
        }
    }

    constructor(release: ReleaseAvatar) {
        super();
        this.release = release;
    }

    show(players: PlayFrame['players'], view?: Presentation) {
        for (let index = this.children.length - 1; index >= 0; index--) {
            const avatar = this.children[index];
            if (
                !players.some((player) => player.id === avatar.name) ||
                isLocal(avatar.name, view) !== (avatar instanceof ExplorerModel)
            ) {
                this.remove(avatar);
                this.release(avatar);
            }
        }
        for (const player of players) {
            let avatar = this.children.find((child) => child.name === player.id);
            if (!avatar) {
                const local = isLocal(player.id, view);
                avatar = local ? new ExplorerModel(this.design) : createPlayerAvatar(player.id);
                if (local) {
                    this.movingUntil = 0;
                }
                avatar.name = player.id;
                this.add(avatar);
            }
            else if (
                view && avatar instanceof ExplorerModel && view.walking &&
                Math.hypot(avatar.position.x - player.x, avatar.position.z - player.z) > .0001
            ) {
                this.movingUntil = view.seconds + .08;
            }
            if (view && avatar instanceof ExplorerModel) {
                avatar.pose(view.seconds, view.walking && view.seconds < this.movingUntil, view.reduced);
                if (view.gesture) {
                    avatar.gesture(view.gesture.name, view.reduced ? .5 : view.gesture.progress);
                }
            }
            avatar.position.set(player.x, player.y, player.z);
            avatar.rotation.y = player.yaw;
        }
    }
}

function createPlayerAvatar(id: string): THREE.InstancedMesh {
    const blocks = new LandscapeBlocks();
    const coat = parkas[id.charCodeAt(id.length - 1) % parkas.length];
    blocks.add([0, 0.93, 0], [0.42, 0.71, 0.32], coat);
    blocks.add([0, 0.72, 0], [0.44, 0.08, 0.34], leather);
    blocks.add([0, 0.72, -0.18], [0.1, 0.09, 0.03], 0xffc550);
    blocks.add([0, 1, -0.17], [0.02, 0.47, 0.02], navy);

    for (const side of [-1, 1]) {
        blocks.add([side * 0.11, 0.38, 0], [0.18, 0.53, 0.25], navy);
        blocks.add([side * 0.11, 0.11, -0.03], [0.2, 0.22, 0.32], leather);
        blocks.add([side * 0.11, 0.035, -0.03], [0.21, 0.07, 0.33], navy);
        blocks.add([side * 0.255, 1, 0], [0.12, 0.49, 0.24], coat);
        blocks.add([side * 0.255, 0.83, 0], [0.13, 0.06, 0.25], wool);
        blocks.add([side * 0.255, 0.69, -0.02], [0.13, 0.17, 0.23], navy);
        blocks.add([side * 0.143, 1.05, -0.17], [0.05, 0.45, 0.03], leather);
    }

    blocks.add([0, 1.02, 0.22], [0.37, 0.48, 0.16], 0x965335);
    blocks.add([0, 1.19, 0.23], [0.4, 0.14, 0.17], 0xb8773e);
    blocks.add([0, 1.08, 0.309], [0.07, 0.13, 0.03], 0xffc550);
    addWinterGear(blocks);

    const light = [255, 255, 255, 255];
    const dark = [218, 218, 218, 255];
    const weave = new THREE.DataTexture(new Uint8Array([...light, ...dark, ...dark, ...light]), 2, 2);
    weave.needsUpdate = true;
    return blocks.createMesh(weave);
}

function addWinterGear(blocks: LandscapeBlocks): void {
    blocks.add([0, eyeHeight - 0.05, 0], [0.42, 0.4, 0.39], 0xad663e);
    blocks.add([0, eyeHeight - 0.06, -0.08], [0.38, 0.34, 0.28], 0xf7b080);
    blocks.add([0, eyeHeight, 0], [0.45, 0.085, 0.42], navy);
    for (const side of [-1, 1]) {
        blocks.add([side * 0.105, eyeHeight, -0.226], [0.2, 0.15, 0.04], navy);
        blocks.add([side * 0.105, eyeHeight, -0.249], [0.153, 0.1, 0.023], 0x1f5268);
        blocks.add([side * 0.105 - 0.03, eyeHeight + 0.02, -0.265], [0.044, 0.04, 0.015], 0xa1fff3);
    }
    blocks.add([0, eyeHeight - 0.235, 0], [0.45, 0.18, 0.46], wool);
    blocks.add([0, eyeHeight - 0.235, 0], [0.46, 0.05, 0.47], 0xe0542e);
    blocks.add([0, eyeHeight + 0.13, 0], [0.48, 0.12, 0.46], 0xe0542e);
    blocks.add([0, eyeHeight + 0.23, 0], [0.4, 0.1, 0.4], 0xff7632);
    blocks.add([0, eyeHeight + 0.3, 0], [0.3, 0.08, 0.3], 0xff7632);
    blocks.add([0, eyeHeight + 0.39, 0], [0.12, 0.12, 0.12], wool);
}
