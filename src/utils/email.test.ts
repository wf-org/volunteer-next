import { normaliseEmail, normaliseOptionalEmail } from './email';

describe('normaliseEmail', () => {
  it('trims and lowercases', () => {
    expect(normaliseEmail('  Person@Example.ORG ')).toBe('person@example.org');
  });
});

describe('normaliseOptionalEmail', () => {
  it('trims and lowercases', () => {
    expect(normaliseOptionalEmail(' Person@Example.ORG')).toBe('person@example.org');
  });

  it.each([[undefined], [null], [''], ['   ']])('returns null for %p', (value) => {
    expect(normaliseOptionalEmail(value)).toBeNull();
  });
});
