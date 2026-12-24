import { storefrontSessionId, storefrontVisitorId } from '../useStorefrontClickTracking';

/** Sets the two signals a browser can send, as `isTrackingSuppressed` reads them. */
function setSignals(doNotTrack: string | null, globalPrivacyControl: boolean): void {
  Object.defineProperty(navigator, 'doNotTrack', { value: doNotTrack, configurable: true });
  Object.defineProperty(navigator, 'globalPrivacyControl', { value: globalPrivacyControl, configurable: true });
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterAll(() => setSignals(null, false));

it.each([
  ['Do Not Track', '1', false],
  ['Global Privacy Control', null, true],
])('leaves nothing in the browser when it sends %s, as /privacy says', (_name, dnt, gpc) => {
  setSignals(dnt, gpc);

  expect(storefrontVisitorId()).toBeNull();
  expect(storefrontSessionId()).toBeNull();
  expect(localStorage).toHaveLength(0);
  expect(sessionStorage).toHaveLength(0);
});

it('keeps one visitor id and one session id otherwise', () => {
  setSignals(null, false);

  const visitor = storefrontVisitorId();
  expect(visitor).toBeTruthy();
  expect(storefrontVisitorId()).toBe(visitor);
  expect(storefrontSessionId()).toBe(storefrontSessionId());
});
