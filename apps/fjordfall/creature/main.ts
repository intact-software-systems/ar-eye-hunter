import './studio.css';
import './lesson.css';
import { bindControls } from './bind-controls.ts';
import { checkOffline } from './check-offline.ts';
import { button, element } from './elements.ts';
import { SaveStatus } from './save-status.ts';
import { openBook } from './sketchbook.ts';
import { Stage } from './stage.ts';
import { Studio } from './studio.ts';

async function start() {
    const canvas = document.querySelector('canvas')!;
    canvas.hidden = true;
    const retry = button('retry');
    retry.hidden = true;
    element('hint').textContent = '';
    let draft;
    try {
        draft = await openBook();
    }
    catch {
        element('hint').textContent = 'Allow local storage to open your sketchbook.';
        retry.hidden = false;
        retry.onclick = start;
        return;
    }
    let stage;
    try {
        stage = new Stage(canvas);
    }
    catch {
        element('hint').textContent = '3D needs WebGL. Try reopening this page.';
        retry.hidden = false;
        retry.onclick = start;
        return;
    }
    const studio = new Studio(draft.book, stage, new SaveStatus(draft.save));
    canvas.hidden = false;
    bindControls(studio, canvas);
}

void start();
const status = element('network');
const timeout = setTimeout(() => status.textContent = 'Online only', 10000);
void checkOffline().then((ready) => {
    clearTimeout(timeout);
    status.textContent = ready ? 'Ready offline' : 'Online only';
});
