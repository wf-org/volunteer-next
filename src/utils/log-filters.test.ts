import { paramsToLogFilters, recordToLogFilters, recordToLogPage } from './log-filters';

describe('recordToLogFilters', () => {
  it('reads valid filters', () => {
    expect(
      recordToLogFilters({
        category: 'email',
        eventId: '0b6a1b9e-5f2c-4c1e-9d7a-2f6b8e1c3a4d',
        searchQuery: '  alex ',
        from: '2026-12-01',
        to: '2026-12-04'
      })
    ).toEqual({
      category: 'email',
      eventId: '0b6a1b9e-5f2c-4c1e-9d7a-2f6b8e1c3a4d',
      searchQuery: 'alex',
      from: '2026-12-01',
      to: '2026-12-04'
    });
  });

  it('drops invalid values instead of passing them on', () => {
    expect(
      recordToLogFilters({
        category: 'everything',
        eventId: 'not-a-uuid',
        searchQuery: '   ',
        from: '12/01/2026',
        to: '2026-13-45'
      })
    ).toEqual({
      category: undefined,
      eventId: undefined,
      searchQuery: undefined,
      from: undefined,
      to: undefined
    });
  });

  it('reads URLSearchParams the same way', () => {
    expect(paramsToLogFilters(new URLSearchParams('category=role&searchQuery=x'))).toEqual(
      expect.objectContaining({ category: 'role', searchQuery: 'x' })
    );
  });
});

describe('recordToLogPage', () => {
  it.each([
    [undefined, 1],
    ['3', 3],
    ['0', 1],
    ['-2', 1],
    ['1.5', 1],
    ['abc', 1]
  ])('page %p is %p', (page, expected) => {
    expect(recordToLogPage({ page })).toBe(expected);
  });
});
