import { groundLevel } from '../../terrain/voxel-world.ts';
import { onGround, overlaps, type Footprint } from '../../world/footprint.ts';
import { blocked, type PlayObject, type PlaySpace } from '../play-space.ts';
import { availableCargo } from './sweep.ts';
import { inContact, rotateOffset, type Tool } from './transport-contact.ts';

export interface Hoist {
    readonly x: number;
    readonly z: number;
    readonly yaw: number;
    readonly height: number;
    readonly top: number;
    readonly mount: number;
    readonly anchorX: number;
    readonly anchorZ: number;
}

export function suspendedBox(candidate: Footprint, cargo: PlayObject, hoist: Hoist) {
    const offset = rotateOffset(candidate.yaw, hoist.x, hoist.z);
    return { ...cargo.box, x: candidate.x + offset.x, z: candidate.z + offset.z, yaw: candidate.yaw + hoist.yaw };
}

function clearVertical(cargo: PlayObject, space: PlaySpace, bottom: number) {
    const free = { ...space, objects: space.objects.filter((body) => body !== cargo) };
    return !blocked(cargo.box, free, {
        altitude: 1,
        bottom: Math.min(bottom, cargo.bottom),
        height: cargo.bounds.height + Math.abs(bottom - cargo.bottom)
    });
}

function pickup(driver: PlayObject, tool: Tool, space: PlaySpace) {
    const settings = tool.clip.transport;
    if (settings?.kind !== 'Gripper' || driver.altitude >= .1 || driver.animations.has(tool.id)) {
        return;
    }
    const height = tool.unit * settings.rise;
    for (const cargo of space.objects) {
        if (
            cargo === driver || cargo.item.cargo !== 'Lift' ||
            !availableCargo(cargo, space) ||
            overlaps(driver.box, cargo.box) || !inContact(driver, tool, cargo)
        ) {
            continue;
        }
        const bottom = driver.elevation + height;
        if (bottom <= cargo.bottom || !clearVertical(cargo, space, bottom)) {
            continue;
        }
        const offset = rotateOffset(-driver.box.yaw, cargo.box.x - driver.box.x, cargo.box.z - driver.box.z);
        const hoist: Hoist = {
            ...offset,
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
    const hooks = driver.tools.filter((tool) =>
        tool.clip.transport?.kind === 'Gripper' &&
        driver.item.parts?.some((part) => part.id === tool.id && part.ability === 'Manual')
    );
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

export function followHoist(driver: PlayObject, cargo: PlayObject) {
    const hoist = driver.hoist;
    if (!hoist) {
        return;
    }
    if (driver.broken) {
        driver.load = undefined;
        driver.hoist = undefined;
        cargo.carrier = undefined;
        cargo.settling = true;
        return;
    }
    cargo.box = suspendedBox(driver.box, cargo, hoist);
    cargo.floor = driver.floor;
    cargo.altitude = driver.elevation - driver.floor + hoist.height - (cargo.bounds.y - cargo.bounds.height / 2);
}

function deliver(driver: PlayObject, cargo: PlayObject, space: PlaySpace) {
    followHoist(driver, cargo);
    if (driver.altitude >= .1) {
        return 'Land to deliver.';
    }
    const floor = space.terrain ? groundLevel(space.terrain, cargo.box) : 0;
    if (floor <= -256 || !space.terrain && !onGround(cargo.box)) {
        return 'Find solid ground.';
    }
    let landing = floor;
    for (const other of space.objects) {
        if (
            other === cargo || other.broken || other.open || other.heldBy || !other.item.solid || other.carrier ||
            space.occupied.has(other)
        ) {
            continue;
        }
        if (overlaps(cargo.box, other.box) && other.deck <= cargo.bottom + 1e-8) {
            landing = Math.max(landing, other.deck);
        }
    }
    if (landing > cargo.bottom || !clearVertical(cargo, space, landing)) {
        return 'Make room below the load.';
    }
    cargo.floor = floor;
    cargo.placementHeight = landing - floor - (cargo.bounds.y - cargo.bounds.height / 2);
    cargo.altitude = 0;
    cargo.carrier = undefined;
    driver.hoist = undefined;
    driver.load = undefined;
    driver.delivered = cargo;
    return 'Delivered ' + cargo.item.name;
}
