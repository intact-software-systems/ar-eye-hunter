import { bridgeDrawingRange, type RainbowBridgeControl } from '../../abilities/world-effect.ts';
import { onRainbowBridge } from '../../terrain/travel-surface.ts';
import { Participant } from '../participant.ts';
import type { PlaySpace } from '../physics/play-space.ts';
import { resolveSpawn } from '../physics/walking-position.ts';
import type { PlayObject } from '../play-object.ts';
import {
    canStopRainbowBridge,
    resolveRainbowBridge,
    type RainbowBridge
} from './rainbow-bridge.ts';

export class RainbowCrossing {
    private span?: { readonly name: string; readonly source: string; readonly bridge: RainbowBridge; };

    trialPlayer(source: PlayObject, space: PlaySpace) {
        if (!space.terrain) {
            for (const x of [9, -9, 5, -5]) {
                const walker = new Participant('solo', resolveSpawn(space, { x, z: -2 }));
                const choice = this.control(walker, space, source);
                if (choice?.bridge && !choice.issue) {
                    return walker;
                }
            }
        }
        const spawn = resolveSpawn(space, { x: source.box.x, z: source.box.z + 3 });
        return new Participant('solo', spawn);
    }

    get bridge() {
        return this.span?.bridge;
    }

    returnBank(player: Participant, space: PlaySpace) {
        const bridge = this.bridge;
        const crossing = { ...space, rainbowBridge: bridge };
        if (bridge && onRainbowBridge(player.pedestrian, crossing) && !canStopRainbowBridge(player, crossing)) {
            return bridge.start;
        }
    }

    control(player: Participant, space: PlaySpace, source?: PlayObject): RainbowBridgeControl | undefined {
        if (this.span) {
            const crossing = { ...space, rainbowBridge: this.span.bridge };
            const issue = canStopRainbowBridge(player, crossing) ? '' : 'Finish crossing before you stop.';
            return { ...this.span, kind: 'Rainbow bridge', active: true, direction: this.span.bridge.direction, issue };
        }
        const drawing = source ?? nearestBridgeDrawing(player, space.objects);
        if (!drawing || drawing.broken || drawing.item.worldEffect !== 'Rainbow bridge') {
            return;
        }
        const range = Math.hypot(drawing.box.x - player.pedestrian.x, drawing.box.z - player.pedestrian.z);
        const aim = resolveRainbowBridge(player, space);
        const issue = range > bridgeDrawingRange
            ? 'Move within ' + bridgeDrawingRange + ' m of your drawing.'
            : aim.issue;
        return {
            ...aim,
            kind: 'Rainbow bridge',
            active: false,
            source: drawing.item.id,
            name: drawing.item.name,
            issue
        };
    }

    change(control: RainbowBridgeControl) {
        if (control.issue) {
            return;
        }
        if (control.active) {
            this.clear();
        }
        else if (control.bridge) {
            this.span = { source: control.source, name: control.name, bridge: control.bridge };
        }
    }

    clear() {
        this.span = undefined;
    }
}

function nearestBridgeDrawing(player: Participant, objects: readonly PlayObject[]) {
    let nearest: PlayObject | undefined;
    let range = bridgeDrawingRange;
    for (const body of objects) {
        if (body.item.worldEffect !== 'Rainbow bridge' || body.broken) {
            continue;
        }
        const distance = Math.hypot(body.box.x - player.pedestrian.x, body.box.z - player.pedestrian.z);
        if (distance <= range) {
            nearest = body;
            range = distance;
        }
    }
    return nearest;
}
