export const vi: any = {
    stubGlobal(k: string, v: unknown) {
        Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
    },
    unstubAllGlobals() {},
    spyOn() {
        throw new Error('no');
    }
};
export const onTestFinished = () => {};
const no: any = () => {};
export const expect: any = no,
    it = no,
    describe = no,
    afterEach = no,
    beforeEach = no,
    beforeAll = no,
    afterAll = no,
    test = no;
