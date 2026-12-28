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
    function current() {
        const next = session.view;
        if (
            session.disposed || session.room || next.mode !== view.mode ||
            next.world !== view.world || next.draft !== view.draft
        ) {
            return false;
        }
        return view.mode === 'Create' || view.mode === 'Draw' ||
            (view.mode === 'Build' && !here && !!view.pending && next.pending === view.pending &&
                next.missingSurface === 'Water');
    }
    session.publish({
        archiving: true,
        notice: launch ? 'Saving copy for launch…' : 'Saving copy…',
        noticeKind: 'saving-copy'
    });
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
            if (view.mode === 'Build' && session.view.world === saved.world) {
                session.publish({ arrival: session.selection }, 'transient');
            }
            return saved.world;
        }
    }
    finally {
        session.publish({ archiving: false });
    }
}
