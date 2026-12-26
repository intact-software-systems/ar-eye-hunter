import type { Participant } from '../play/participant.ts';
import type { PlayObject } from '../play/play-object.ts';
import type { RuleAction } from '../rules/rule-actions.ts';
import type { Terrain } from '../terrain/landscapes.ts';
import { terrainCell } from '../terrain/voxel-world.ts';
import { onGround } from '../world/geometry/footprint.ts';
import type { Ability } from './ability.ts';

// Trial results stay local to this run. The room protocol and authored world never carry them.
export class AbilityTrial {
    readonly body: PlayObject;
    readonly name: Ability;
    success?: Ability;
    constructor(body: PlayObject, name: Ability) {
        this.body = body;
        this.name = name;
    }

    // Only observe the selected creation's generated ability actions. An advanced
    // rule or course fixture can produce an identical sound or launch.
    performed(action: RuleAction, player: Participant, wasOpen: boolean, previousTeleport: number) {
        if (
            this.success ||
            !this.body.abilityRules.some((rule) => rule.trigger !== 'Honk input' && rule.actions.includes(action))
        ) {
            return;
        }
        if (this.name === 'Open and close' && action.kind === 'Toggle open' && this.body.open !== wasOpen) {
            this.success = this.name;
        }
        if (this.name !== action.kind) {
            return;
        }
        switch (this.name) {
            case 'Light up':
            case 'Play sound':
                this.success = this.name;
                break;
            case 'Teleport':
                if (player.teleportUntil !== previousTeleport) {
                    this.success = this.name;
                }
                break;
            case 'Bounce':
                if (!player.driver && player.impulse > 0) {
                    this.success = this.name;
                }
                break;
            case 'Pick up':
                if (player.held === this.body) {
                    this.success = this.name;
                }
        }
    }
    motion(player: Participant, terrain: Terrain | undefined, tick: number) {
        const { body, name } = this;
        if (this.success || body.broken) {
            return;
        }
        const { box, item, altitude } = body;
        const moved = Math.hypot(box.x - item.x, box.z - item.z) > .05;
        switch (name) {
            case 'Fly':
                if (player.driver === body && altitude >= .1) {
                    this.success = name;
                }
                break;
            case 'Float':
            case 'Drive': {
                if (!moved || player.driver !== body || altitude >= .1) {
                    return;
                }
                const water = terrain
                    ? terrainCell(terrain, { x: Math.floor(box.x), y: body.floor - 1, z: Math.floor(box.z) }) ===
                        'Water'
                    : !onGround(box);
                if (water === (name === 'Float')) {
                    this.success = name;
                }
                break;
            }
            case 'Follow':
            case 'Move':
                if (moved && !item.behavior && !item.swim && !body.carrier) {
                    this.success = name;
                }
                break;
            case 'Spin':
                if (
                    item.abilities?.axis === 'y'
                        ? box.yaw !== item.turns * Math.PI / 2
                        : tick > 0 && item.abilities?.spin
                ) {
                    this.success = name;
                }
        }
    }
}
