import { overlaps } from '../../world/geometry/footprint.ts';
import type { PlayObject } from '../play-object.ts';
import { clearVertical, deliver, type Hoist } from './hoist.ts';
import type { PlaySpace } from './play-space.ts';
import { availableCargo } from './sweep.ts';
import { inContact, rotateOffset, toolFootprint, type Tool } from './transport-contact.ts';

function pickup(driver: PlayObject, tool: Tool, space: PlaySpace) {
    const settings = tool.clip.transport;
    if (
        settings?.kind !== 'Gripper' || driver.animations.has(tool.id) ||
        driver.item.parts?.some((part) => part.whole && driver.animations.has(part.id))
    ) {
        return;
    }
    const reach = tool.unit * settings.rise;
    for (const cargo of space.objects) {
        if (
            cargo === driver || cargo.item.cargo !== 'Lift' ||
            !availableCargo(cargo, space)
        ) {
            continue;
        }
        const hanging = driver.flying && overlaps(toolFootprint(driver, tool), cargo.box);
        if (hanging) {
            const gap = driver.elevation - cargo.deck;
            if (gap > reach + 1e-8 || gap < Math.min(.25, reach / 2)) {
                continue;
            }
        }
        else if (driver.flying || overlaps(driver.box, cargo.box) || !inContact(driver, tool, cargo)) {
            continue;
        }
        const clearance = Math.min(.5, (driver.elevation - cargo.deck) * .65);
        const height = hanging ? -cargo.bounds.height - clearance : reach;
        const bottom = driver.elevation + height;
        if (bottom <= cargo.bottom || !clearVertical(cargo, space, bottom)) {
            continue;
        }
        const offset = rotateOffset(-driver.box.yaw, cargo.box.x - driver.box.x, cargo.box.z - driver.box.z);
        const hoist: Hoist = {
            ...offset,
            reach,
            yaw: cargo.box.yaw - driver.box.yaw,
            height,
            top: height + cargo.bounds.height,
            mount: tool.pad.y + tool.pad.height / 2 + (driver.travelSize?.clearance ?? 0),
            anchorX: tool.pad.x,
            anchorZ: tool.pad.z
        };
        return { cargo, hoist };
    }
}

export function craneAction(driver: PlayObject, space: PlaySpace) {
    if (
        !space.inventions || driver.item.abilities?.rideable || driver.item.swim || !driver.item.solid || driver.open ||
        driver.broken || driver.item.behavior?.kind === 'Carry'
    ) {
        return;
    }
    if (driver.hoist && driver.load) {
        const cargo = driver.load;
        return { prompt: 'Deliver ' + cargo.item.name, perform: () => deliver(driver, cargo, space) };
    }
    if (driver.load) {
        return;
    }
    const hooks = driver.mobileHooks;
    if (!hooks.length) {
        return;
    }
    if (!driver.delivered && !space.objects.some((body) => body.carrier === driver)) {
        for (const hook of hooks) {
            const match = pickup(driver, hook, space);
            if (!match) {
                continue;
            }
            const { cargo, hoist } = match;
            return {
                prompt: 'Grip ' + cargo.item.name,
                perform: () => {
                    driver.load = cargo;
                    driver.hoist = hoist;
                    cargo.carrier = driver;
                    cargo.placementHeight = 0;
                    return 'Gripped ' + cargo.item.name;
                }
            };
        }
    }
    return { prompt: undefined, perform: undefined };
}
