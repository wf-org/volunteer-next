/**
 * Service for the activity log: recording who did what, and reading it back (with emails)
 * for the admin log page
 * @since 2026-12-04
 */

import pool from '@/db';
import { PoolClient } from 'pg';

/**
 * The user the current request is acting as, or null outside a signed-in request (imports run
 * by the system, auth hooks, the mailer). Loaded lazily: the session imports the services.
 */
const getCurrentActorId = async (): Promise<UserId | null> => {
  try {
    const { currentUser } = await import('@/session');
    return (await currentUser())?.id ?? null;
  } catch {
    return null;
  }
};

/**
 * Records an activity. Missing event, team and names are filled in from the shift or team
 * given. Never throws: a failure to log is reported but doesn't stop the action itself.
 * @param entry.type - What happened
 * @param entry.actorId - Who did it; defaults to the signed-in user. Pass null for the system.
 * @param entry.userId - Who it happened to, if anyone
 * @param entry.eventId - The event it belongs to, if not implied by the shift or team
 * @param entry.teamId - The team, if not implied by the shift
 * @param entry.shiftId - The shift, if any
 * @param entry.details - Anything else worth keeping, e.g. the role given
 * @param client - Database client, to log inside the action's transaction
 */
export const logActivity = async (
  entry: {
    type: ActivityType;
    actorId?: UserId | null;
    userId?: UserId;
    eventId?: EventId;
    teamId?: TeamId;
    shiftId?: ShiftId;
    details?: Record<string, unknown>;
  },
  client?: PoolClient
): Promise<void> => {
  const db = client || pool;
  try {
    const actorId = entry.actorId === undefined ? await getCurrentActorId() : entry.actorId;
    await db.query(
      `
      INSERT INTO activity_log ("type", "actorId", "userId", "eventId", "teamId", "shiftId", "details")
      SELECT
        $1, $2, $3,
        COALESCE($4::uuid, t."eventId"),
        COALESCE($5::uuid, t.id),
        $6::uuid,
        jsonb_strip_nulls(jsonb_build_object('shiftTitle', s.title, 'teamName', t.name))
          || COALESCE($7::jsonb, '{}'::jsonb)
      FROM (SELECT 1) AS one
      LEFT JOIN shift s ON s.id = $6::uuid
      LEFT JOIN team t ON t.id = COALESCE(s."teamId", $5::uuid)
      `,
      [
        entry.type,
        actorId,
        entry.userId ?? null,
        entry.eventId ?? null,
        entry.teamId ?? null,
        entry.shiftId ?? null,
        entry.details ? JSON.stringify(entry.details) : null
      ]
    );
  } catch (error) {
    console.error('Could not log activity %s:', entry.type, error);
  }
};

/** Activity types in each log category, for filtering */
const CATEGORY_TYPES: Record<Exclude<ActivityCategory, 'email'>, ActivityType[]> = {
  signup: ['shift.volunteer_added', 'shift.volunteer_removed'],
  shift: ['shift.created', 'shift.updated', 'shift.deleted'],
  role: ['role.added', 'role.removed'],
  event: ['event.created', 'event.updated', 'event.deleted', 'event.archived', 'event.unarchived'],
  team: ['team.created', 'team.updated', 'team.deleted'],
  qualification: [
    'qualification.created',
    'qualification.updated',
    'qualification.deleted',
    'qualification.granted',
    'qualification.revoked'
  ]
};

export const LOG_PAGE_SIZE = 50;

/**
 * Reads the activity log merged with the email queue, newest first
 * @param filters - What to show
 * @param page - Page number, from 1
 * @returns One page of entries, and whether there are more
 */
export const getLogEntries = async (
  filters: LogFilters,
  page = 1
): Promise<{ entries: LogEntry[]; hasMore: boolean }> => {
  const values: unknown[] = [];
  const where: string[] = [];
  const param = (value: unknown) => {
    values.push(value);
    return `$${values.length}`;
  };

  if (filters.category === 'email') {
    where.push(`l."type" LIKE 'email.%'`);
  } else if (filters.category) {
    where.push(`l."type" = ANY(${param(CATEGORY_TYPES[filters.category])}::text[])`);
  }
  if (filters.eventId) {
    where.push(`l."eventId" = ${param(filters.eventId)}`);
  }
  if (filters.from) {
    where.push(`l."at" >= ${param(filters.from)}::date`);
  }
  if (filters.to) {
    // Inclusive of the whole "to" day
    where.push(`l."at" < ${param(filters.to)}::date + 1`);
  }
  if (filters.searchQuery) {
    const like = param(`%${filters.searchQuery.replace(/[\\%_]/g, '\\$&')}%`);
    where.push(`(
      actor.name ILIKE ${like} OR actor.email ILIKE ${like} OR
      u.name ILIKE ${like} OR u."chosenName" ILIKE ${like} OR u.email ILIKE ${like} OR
      l."details"->>'shiftTitle' ILIKE ${like} OR l."details"->>'teamName' ILIKE ${like} OR
      l."details"->>'eventName' ILIKE ${like} OR l."details"->>'qualificationName' ILIKE ${like} OR
      l."emailTo" ILIKE ${like} OR l."emailSubject" ILIKE ${like}
    )`);
  }

  const limit = param(LOG_PAGE_SIZE + 1);
  const offset = param((Math.max(1, page) - 1) * LOG_PAGE_SIZE);

  const result = await pool.query(
    `
    WITH l AS (
      SELECT
        a.id::text AS id,
        a."createdAt" AS at,
        a."type",
        a."actorId",
        a."userId",
        a."eventId"::text AS "eventId",
        a."details",
        NULL::text AS "emailTo",
        NULL::text AS "emailSubject",
        NULL::text AS "emailTemplate",
        NULL::int AS "emailRetries"
      FROM activity_log a
      UNION ALL
      SELECT
        e.id::text,
        COALESCE(e."sentAt", e."createdAt"),
        CASE
          WHEN e."sentAt" IS NOT NULL THEN 'email.sent'
          WHEN e."retries" > 0 THEN 'email.failed'
          ELSE 'email.pending'
        END,
        NULL,
        e."params"->>'userId',
        e."params"->>'eventId',
        jsonb_strip_nulls(jsonb_build_object('sendAfter', e."sendAfter")),
        e."to",
        e."subject",
        e."template",
        e."retries"
      FROM email e
    )
    SELECT
      l.*,
      actor.name AS "actorName",
      u."chosenName" AS "userName",
      ev.name AS "eventName"
    FROM l
    LEFT JOIN "user" actor ON actor.id = l."actorId"
    LEFT JOIN "user" u ON u.id = l."userId"
    LEFT JOIN event ev ON ev.id::text = l."eventId"
    ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY l.at DESC, l.id
    LIMIT ${limit} OFFSET ${offset}
    `,
    values
  );

  const rows = result.rows.slice(0, LOG_PAGE_SIZE);
  return {
    entries: rows.map(
      (row): LogEntry => ({
        id: row.id,
        at: row.at,
        type: row.type,
        actorId: row.actorId ?? undefined,
        actorName: row.actorName ?? undefined,
        userId: row.userId ?? undefined,
        userName: row.userName ?? undefined,
        eventId: row.eventId ?? undefined,
        eventName: row.eventName ?? undefined,
        details: row.details ?? {},
        email: row.type.startsWith('email.')
          ? {
              to: row.emailTo ?? undefined,
              subject: row.emailSubject ?? undefined,
              template: row.emailTemplate ?? undefined,
              retries: row.emailRetries ?? 0
            }
          : undefined
      })
    ),
    hasMore: result.rows.length > LOG_PAGE_SIZE
  };
};
