import type { StudioSession } from '../studio/studio-session.ts';
import type { WorldLibrary } from '../world-library.ts';

export async function saveRelease(session: StudioSession, release: WorldLibrary.Release, launch: boolean) {
    const view = session.view;
    const here = release.target === view.world;
    const workspace = session.tabs.snapshot(view);
    if (here && workspace.pending) {
        session.message('Finish or cancel the placement in Build first.');
        return;
    }
    if (here) {
        const issue = session.tabs.worldIssue(view, { ...view.world, objects: [...view.world.objects, release.item] });
        if (issue) {
            session.message(issue);
            return;
        }
    }
    const current = () =>
        !session.disposed && !session.room && (view.mode === 'Create' || view.mode === 'Draw') &&
        session.view.mode === view.mode &&
        session.view.world === view.world && session.view.draft === view.draft;
    session.archiving = true;
    session.message(launch ? 'Saving copy for launch…' : 'Saving copy…', 'saving-copy');
    try {
        const saved = await session.files.saveRelease(release, current, workspace);
        if (!saved || session.disposed) {
            return;
        }
        session.tabs.building.record({ world: release.target, expected: saved.world });
        if (here) {
            if (!current()) {
                session.publish({
                    ...saved,
                    notice: 'Copy saved. Your current edit is still open.',
                    noticeKind: 'success'
                });
                session.saveWorkspace();
                return;
            }
            const build = session.tabs.open('Build', { ...view, world: saved.world });
            session.publish({ ...build, ...saved, selected: release.item.id, tool: 'Orbit' });
        }
        if (!saved.draftNotice && !saved.notice) {
            return saved.world;
        }
    }
    finally {
        session.archiving = false;
        session.publish({});
    }
}
