import { rallar } from '@shared-web/browser/rallar.ts';
import { createRoot } from 'react-dom/client';

import { FollowPage } from './follow/follow-page.tsx';
import { StageVisit } from './follow/stage-visit.ts';
import { HostPage } from './host/host-page.tsx';
import { STAGE_SCOPE } from './show/show-topic.ts';
import { readStageLink } from './show/stage-link.ts';

rallar.configure({ apiBaseUrl: location.origin });
rallar.setDefaults(STAGE_SCOPE);

const root = createRoot(document.querySelector('#stage')!);
const page = location.pathname === '/screen' ? 'screen' : location.pathname === '/join' ? 'join' : undefined;
if (page === undefined) {
    root.render(<HostPage rallar={rallar} />);
}
else {
    const link = readStageLink(new URL(location.href));
    const visit = link && new StageVisit({ rallar, page, link });
    root.render(<FollowPage page={page} visit={visit} />);
    void visit?.start();
}
// A scanned code can open a second show in a tab that shows the first one.
window.addEventListener('hashchange', () => location.reload());
