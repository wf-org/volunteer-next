import { cleanEnvValue, envFlag, isTicketingEnabled } from './environment';

// --- Environment ---------------------------------------------------------------

const ENV_KEYS = ['TICKETING_PROVIDER', 'OAUTH_PROVIDER_ID'] as const;
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

/** Sets an environment variable, or removes it. (Assigning undefined would store the string "undefined".) */
const setEnv = (key: (typeof ENV_KEYS)[number], value?: string) => {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
};

afterAll(() => {
  ENV_KEYS.forEach((key) => setEnv(key, originalEnv[key]));
  jest.restoreAllMocks();
});

// --- isTicketingEnabled -------------------------------------------------------------------

describe('isTicketingEnabled', () => {
  it.each([
    { provider: undefined, auth: 'auth', enabled: false },
    { provider: '', auth: 'auth', enabled: false },
    { provider: 'eventbrite', auth: 'auth', enabled: false },
    { provider: 'pretix', auth: 'auth', enabled: true },
    { provider: 'pretix', auth: undefined, enabled: false }
  ])(
    'returns $enabled when TICKETING_PROVIDER is $provider and OAUTH_PROVIDER_ID is $auth',
    ({ provider, auth, enabled }) => {
      setEnv('TICKETING_PROVIDER', provider);
      setEnv('OAUTH_PROVIDER_ID', auth);
      expect(isTicketingEnabled()).toBe(enabled);
    }
  );
});

describe('cleanEnvValue', () => {
  it.each([
    ['value', 'value'],
    ['  value  ', 'value'],
    ['value # a comment', 'value'],
    ['https://example.org/#anchor', 'https://example.org/#anchor']
  ])('cleans %p to %p', (value, expected) => {
    expect(cleanEnvValue(value)).toBe(expected);
  });

  it.each([[undefined], [''], ['   '], ['   # only a comment']])(
    'returns undefined for %p',
    (value) => {
      expect(cleanEnvValue(value)).toBeUndefined();
    }
  );
});

describe('envFlag', () => {
  it.each([['true'], ['TRUE'], [' true # on']])('is true for %p', (value) => {
    expect(envFlag(value, false)).toBe(true);
  });

  it.each([['false'], ['yes'], ['1']])('is false for %p', (value) => {
    expect(envFlag(value, true)).toBe(false);
  });

  it.each([[undefined], [''], ['  ']])('uses the default for %p', (value) => {
    expect(envFlag(value, true)).toBe(true);
    expect(envFlag(value, false)).toBe(false);
  });
});
