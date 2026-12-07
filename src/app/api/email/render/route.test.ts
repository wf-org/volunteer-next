import { POST } from './route';
import { renderDeferredEmail } from '@/lib/deferred-email';
import { NextRequest } from 'next/server';

jest.mock('next/server', () => {
  class MockNextResponse {
    body: unknown;
    status: number;
    constructor(body: unknown, init?: { status?: number }) {
      this.body = body;
      this.status = init?.status ?? 200;
    }
    static json(data: unknown, init?: { status?: number }) {
      return new MockNextResponse(data, init);
    }
  }
  return { NextResponse: MockNextResponse };
});
jest.mock('@/lib/deferred-email', () => ({
  ...jest.requireActual('@/lib/deferred-email'),
  renderDeferredEmail: jest.fn()
}));
jest.mock('@/service/event-service', () => ({}));
jest.mock('@/service/shift-service', () => ({}));
jest.mock('@/service/team-service', () => ({}));
jest.mock('@/service/user-service', () => ({}));
jest.mock('@/email/template', () => ({}));

const makeRequest = (auth: string | null, body: unknown) =>
  ({
    headers: new Headers(auth ? { authorization: auth } : {}),
    json: async () => {
      if (body === undefined) {
        throw new SyntaxError('bad json');
      }
      return body;
    }
  }) as unknown as NextRequest;

const validBody = { template: 'ShiftEmail', params: { eventId: 'e1', userId: 'u1' } };

describe('POST /api/email/render', () => {
  const originalSecret = process.env.MAILER_SECRET;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.MAILER_SECRET = 'shh';
  });

  afterAll(() => {
    process.env.MAILER_SECRET = originalSecret;
  });

  it('is not found when no secret is configured', async () => {
    delete process.env.MAILER_SECRET;
    const res = await POST(makeRequest('Bearer ', validBody));
    expect(res.status).toBe(404);
    expect(renderDeferredEmail).not.toHaveBeenCalled();
  });

  it.each([null, 'Bearer wrong', 'shh'])('rejects authorization %p', async (auth) => {
    const res = await POST(makeRequest(auth, validBody));
    expect(res.status).toBe(401);
    expect(renderDeferredEmail).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid JSON', undefined],
    ['an unknown template', { ...validBody, template: 'NotifyEmail' }],
    ['missing params', { template: 'ShiftEmail' }],
    ['a non-string id', { template: 'ShiftEmail', params: { eventId: 1, userId: 'u1' } }]
  ])('rejects %s', async (_, body) => {
    const res = await POST(makeRequest('Bearer shh', body));
    expect(res.status).toBe(400);
    expect(renderDeferredEmail).not.toHaveBeenCalled();
  });

  it('returns the built email', async () => {
    const email = { to: 'v@example.com', subject: 'S', body: '<p>B</p>' };
    (renderDeferredEmail as jest.Mock).mockResolvedValue(email);
    const res = await POST(makeRequest('Bearer shh', validBody));
    expect(renderDeferredEmail).toHaveBeenCalledWith('ShiftEmail', { eventId: 'e1', userId: 'u1' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(email);
  });

  it('returns 204 when there is nothing to send', async () => {
    (renderDeferredEmail as jest.Mock).mockResolvedValue(null);
    const res = await POST(makeRequest('Bearer shh', validBody));
    expect(res.status).toBe(204);
  });
});
