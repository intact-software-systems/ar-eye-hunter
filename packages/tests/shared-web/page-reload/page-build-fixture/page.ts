import { getPageBuild } from '../../../../shared-web/browser/page-reload/page-build.ts';

document.title = JSON.stringify(getPageBuild());
