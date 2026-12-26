import { overlapsHeight, touchesSolid } from '../play/physics/collision.ts';
import type { PlaySpace } from '../play/physics/play-space.ts';
import { availableCargo } from '../play/physics/sweep.ts';
import { inContact } from '../play/physics/transport-contact.ts';
import type { PlayObject } from '../play/play-object.ts';
import { overlaps } from '../world/geometry/footprint.ts';
import type { arrivalTriggers } from './object-rule.ts';

function touching(source: PlayObject, other: PlayObject) {
    if (overlapsHeight(other, source.bottom, source.deck - source.bottom)) {
        return touchesSolid(source.box, other.box, true);
    }
    return (Math.abs(other.bottom - source.deck) < 1e-6 || Math.abs(other.deck - source.bottom) < 1e-6) &&
        overlaps(source.box, other.box);
}

function present(body: PlayObject) {
    return !body.broken && !body.open && !body.heldBy && !body.carrier && !body.settling;
}

interface Contacts {
    readonly drawings: Set<PlayObject>;
    readonly cargo: Set<PlayObject>;
}

export class ArrivalSensors {
    private readonly previous = new WeakMap<PlayObject, Contacts>();
    private readonly drawings = new Set<PlayObject>();
    private readonly cargo = new Set<PlayObject>();

    // Snapshot all sensors before rules mutate the world. Simultaneous arrivals give one pulse per trigger.
    sample(space?: PlaySpace) {
        this.drawings.clear();
        this.cargo.clear();
        if (!space) {
            return;
        }
        let free: Set<PlayObject> | undefined;
        for (const source of space.objects) {
            const drawings = source.item.rules.some((rule) => rule.trigger === 'Creation arrives');
            const cargo = source.item.rules.some((rule) => rule.trigger === 'Cargo arrives');
            if (!drawings && !cargo) {
                continue;
            }
            if (cargo) {
                free ??= new Set(space.objects.filter((body) => body.item.cargo && availableCargo(body, space)));
            }
            const previous = this.previous.get(source);
            const contacts: Contacts = { drawings: new Set(), cargo: new Set() };
            this.previous.set(source, contacts);
            if (!present(source)) {
                continue;
            }
            for (const other of space.objects) {
                if (source === other || !other.item.solid || !present(other)) {
                    continue;
                }
                const contact = touching(source, other);
                if (drawings && (contact || source.postCar === other)) {
                    contacts.drawings.add(other);
                    if (!previous?.drawings.has(other)) {
                        this.drawings.add(source);
                    }
                }
                if (!cargo || !free?.has(other)) {
                    continue;
                }
                // A fitted tool receives a load only where it can take it, e.g. on the upper face of a belt.
                if (source.tools.length ? !source.tools.some((tool) => inContact(source, tool, other)) : !contact) {
                    continue;
                }
                contacts.cargo.add(other);
                if (!previous?.cargo.has(other)) {
                    this.cargo.add(source);
                    space.factory?.detect(source, other);
                    space.machineTrial?.detect(source, other);
                }
            }
        }
    }

    triggered(source: PlayObject, trigger: typeof arrivalTriggers[number]) {
        return (trigger === 'Cargo arrives' ? this.cargo : this.drawings).has(source);
    }
}
