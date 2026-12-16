import { type FjordWorld } from '../fjord-world.ts';
import { editView, type StudioView } from '../studio-view.ts';
import type { StudioSession } from './studio-session.ts';

function accept(session: StudioSession, world: FjordWorld, token?: string) {
    session.room?.edits.edit(world, token);
    session.publish(editView(session.view, world));
    if (!session.room) {
        void session.files.save();
    }
}
export function commit(session: StudioSession, world: FjordWorld, token?: string) {
    return !session.archiving && commitEdit(session, { world, token, view: session.view });
}
interface WorldChange {
    readonly world: FjordWorld;
    readonly token: string | undefined;
    readonly view: StudioView;
}
export function commitEdit(session: StudioSession, { world, token, view }: WorldChange) {
    if (session.tabs.submittedDraft) {
        session.message('Wait for the room to confirm your draft before making another change.');
        return false;
    }
    if (session.room?.offline || session.view.busy || session.view.mode === 'Play') {
        return false;
    }
    const issue = session.tabs.worldIssue(view, world);
    if (issue) {
        session.message(issue);
        return false;
    }
    session.tabs.record(session.view, world);
    accept(session, world, token);
    return true;
}
export function history(session: StudioSession, redo: boolean) {
    if (session.archiving && session.view.mode !== 'Create') {
        return;
    }
    if (
        session.tabs.submittedDraft || (session.room?.offline && session.view.mode !== 'Create') ||
        session.view.mode === 'Play'
    ) {
        return;
    }
    if (session.view.mode !== 'Create' && session.room?.edits.saving) {
        session.message('Wait for the room to save your edit, then try Undo or Redo again.');
        return;
    }
    const previous = session.tabs.step(session.view, redo);
    if (previous?.world) {
        accept(session, previous.world);
        session.tool('Orbit');
    }
    else if (previous) {
        session.publish(previous);
    }
}
