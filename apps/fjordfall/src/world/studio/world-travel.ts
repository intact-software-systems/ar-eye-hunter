import type { StudioSession } from './studio-session.ts';

export function linkPortal(session: StudioSession, object: string, world: string) {
    const view = session.view;
    if (
        session.room || view.mode !== 'Build' || view.busy || view.pending ||
        !view.world.objects.some((item) => item.id === object)
    ) {
        return;
    }
    if (world && (world === view.world.id || !view.worlds.some((slot) => slot.id === world))) {
        return;
    }
    const portals = view.portals.filter((link) => link.object !== object);
    if (world) {
        portals.push({ object, world });
    }
    session.publish({ portals });
}
export async function travel(session: StudioSession, object?: string) {
    const view = session.view;
    const destination = object === undefined
        ? view.returnWorld
        : view.portals.find((link) => link.object === object)?.world;
    if (destination && (!object || view.world.objects.some((item) => item.id === object))) {
        await travelTo(session, {
            destination,
            returnWorld: object === undefined ? undefined : view.world.id,
            meet: undefined
        });
    }
}
export async function visitCompanionHome(session: StudioSession) {
    const { bond } = session.companion.snapshot();
    const view = session.view;
    if (!bond || view.world.game) {
        return;
    }
    const home = view.worlds.find((world) => world.id === bond.world);
    if (home && !home.game && home.objects.some((item) => item.id === bond.object)) {
        await travelTo(session, { destination: home.id, returnWorld: view.world.id, meet: bond.object });
    }
}
interface Journey {
    readonly destination: string;
    readonly returnWorld: string | undefined;
    readonly meet: string | undefined;
}
async function travelTo(session: StudioSession, { destination, returnWorld, meet }: Journey) {
    const view = session.view;
    if (
        session.room || view.mode !== 'Play' || view.testing || view.busy || view.status !== 'Saved' ||
        destination === view.world.id
    ) {
        return;
    }
    if (view.draftSaving) {
        await session.files.draftSave;
    }
    if (
        session.disposed || session.room || session.view.world !== view.world || session.view.mode !== 'Play' ||
        session.view.testing || session.view.busy || session.view.draftSaving
    ) {
        return;
    }
    if (session.view.draftNotice) {
        session.message('Check the workspace warning before travelling.');
        return;
    }
    await session.files.switchWorld(destination, 'portal');
    if (session.disposed || session.view.world.id !== destination) {
        return;
    }
    if (meet && session.view.world.objects.some((item) => item.id === meet)) {
        session.released = { visit: meet };
    }
    session.publish({ ...session.tabs.open('Play', session.view), returnWorld });
}
