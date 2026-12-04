/**
 * Builds a deferred queued email from current data, for the mailer to send.
 * Only the mailer may call it: requests must carry `Authorization: Bearer <MAILER_SECRET>`.
 * Responds 200 with { to, subject, body }, or 204 if there is nothing to send any more.
 * @since 2026-12-04
 */

import { isDeferredTemplate, renderDeferredEmail } from '@/lib/deferred-email';
import { BadRequestResponse, NotFoundResponse } from '@/lib/response';
import { timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';

const isAuthorised = (request: NextRequest, secret: string): boolean => {
  const given = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
};

const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

export const POST = async (request: NextRequest): Promise<NextResponse> => {
  const secret = process.env.MAILER_SECRET;
  // Without a secret the endpoint doesn't exist, rather than being open
  if (!secret) {
    return NotFoundResponse();
  }
  if (!isAuthorised(request, secret)) {
    return new NextResponse('Unauthorized', { status: 401 });
  }

  let payload: { template?: unknown; params?: { eventId?: unknown; userId?: unknown } };
  try {
    payload = await request.json();
  } catch {
    return BadRequestResponse('Invalid JSON');
  }
  const { template, params } = payload ?? {};
  if (!isDeferredTemplate(template)) {
    return BadRequestResponse('Unknown template');
  }
  if (!isId(params?.eventId) || !isId(params?.userId)) {
    return BadRequestResponse('Invalid params');
  }

  const email = await renderDeferredEmail(template, {
    eventId: params.eventId,
    userId: params.userId
  });
  if (!email) {
    return new NextResponse(null, { status: 204 });
  }
  return NextResponse.json(email);
};
