// Mesa needs the virtual X display provided by the Ubuntu release jobs.
export const chromiumLaunch = {
    args: process.env.FJORDFALL_CHROMIUM_RENDERER === 'mesa'
        ? ['--use-angle=gl', '--ignore-gpu-blocklist']
        : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
};
