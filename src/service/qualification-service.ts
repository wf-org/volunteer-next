/**
 * Service for managing qualifications in the database
 * @since 2026-03-03
 * @author Michael Townsend <@continuities>
 */

import pool from '@/db';
import { logActivity } from '@/service/activity-service';
import { diffRecords } from '@/utils/record-diff';
import { PoolClient } from 'pg';
import { cache } from 'react';

const rowToQualification = (row: any): QualificationInfo => ({
  id: row.id,
  eventId: row.eventId,
  teamId: row.teamId,
  name: row.name,
  errorMessage: row.errorMessage
});

/** Logs a change to a qualification, with its name as it is now */
const logQualification = (
  type: ActivityType,
  qualification: Pick<QualificationInfo, 'id' | 'name' | 'eventId' | 'teamId'>,
  client: PoolClient | undefined,
  extra: { userId?: UserId; details?: Record<string, unknown> } = {}
) =>
  logActivity(
    {
      type,
      eventId: qualification.eventId,
      teamId: qualification.teamId ?? undefined,
      userId: extra.userId,
      details: {
        qualificationId: qualification.id,
        qualificationName: qualification.name,
        ...extra.details
      }
    },
    client
  );

/** Reads a qualification for logging, before it changes or goes */
const getQualificationForLog = async (
  db: PoolClient | typeof pool,
  qualificationId: QualificationId
): Promise<QualificationInfo | undefined> => {
  const { rows } = await db.query(
    `SELECT id, "eventId", "teamId", name, "errorMessage" FROM qualification WHERE id = $1`,
    [qualificationId]
  );
  return rows[0] ? rowToQualification(rows[0]) : undefined;
};

/**
 * Fetches a list of qualifications associated with a specific event.
 * @param eventId - The ID of the event to fetch qualifications for
 * @returns A list of qualifications associated with the specified event
 */
export const getQualificationsForEvent = cache(
  async (eventId: EventId): Promise<QualificationInfo[]> => {
    console.info(`Fetching qualifications for event ${eventId}`);
    const res = await pool.query(
      `
        SELECT
          "id",
          "eventId",
          "teamId",
          "name",
          "errorMessage"
        FROM qualification
        WHERE "eventId" = $1
     `,
      [eventId]
    );
    return res.rows.map(rowToQualification);
  }
);

/**
 * Fetches a list of qualifications associated with specific events.
 * @param eventIds - List of EventIds to fetch qualifications for
 * @returns A list of qualifications associated with the specified events
 */
export const getQualificationsForEvents = cache(
  async (eventIds: EventId[]): Promise<QualificationInfo[]> => {
    console.info(`Fetching qualifications for events ${eventIds.toString()}`);
    if (eventIds.length === 0) {
      return [];
    }
    const res = await pool.query(
      `
        SELECT
          "id",
          "eventId",
          "teamId",
          "name",
          "errorMessage"
        FROM qualification
        WHERE "eventId" = ANY($1)
     `,
      [eventIds]
    );
    return res.rows.map(rowToQualification);
  }
);

/**
 * Fetches a list of qualifications associated with specific teams
 * @param teamIds - List of TeamIds to fetch qualifications for
 * @returns A list of qualifications associated with the specified teams
 */
export const getQualificationsForTeams = cache(
  async (teamIds: TeamId[]): Promise<QualificationInfo[]> => {
    console.info(`Fetching qualifications for teams ${teamIds.toString()}`);
    const res = await pool.query(
      `
        SELECT
          "id",
          "eventId",
          "teamId",
          "name",
          "errorMessage"
        FROM qualification
        WHERE "teamId" = ANY($1)
     `,
      [teamIds]
    );
    return res.rows.map(rowToQualification);
  }
);

/**
 * Fetches a qualification by its ID.
 * @param qualificationId - The ID of the qualification to fetch
 * @returns The qualification information if found, or null if not found
 */
export const getQualificationById = cache(
  async (qualificationId: QualificationId): Promise<QualificationInfo | null> => {
    console.info(`Fetching qualification with id ${qualificationId}`);
    const res = await pool.query(
      `
        SELECT
          "id",
          "eventId",
          "teamId",
          "name",
          "errorMessage"
        FROM qualification
        WHERE id = $1
     `,
      [qualificationId]
    );
    if (res.rowCount === 0) {
      return null;
    }
    return rowToQualification(res.rows[0]);
  }
);

/**
 * Fetches a list of event qualifications assigned to a specific user.
 * @param userId - The ID of the user to fetch qualifications for
 * @param eventId - The ID of the event to filter qualifications by
 * @returns A list of qualifications assigned to the specified user
 */
export const getQualificationsForUser = cache(
  async (userId: UserId, eventId: EventId): Promise<QualificationInfo[]> => {
    console.info(`Fetching qualifications for user ${userId}`);
    const res = await pool.query(
      `
        SELECT
          q."id",
          q."eventId",
          q."teamId",
          q."name",
          q."errorMessage"
        FROM qualification q
        JOIN "user_qualification" uq ON q.id = uq."qualificationId"
        WHERE uq."userId" = $1 AND q."eventId" = $2
     `,
      [userId, eventId]
    );
    return res.rows.map(rowToQualification);
  }
);

/**
 * Creates a new qualification in the database.
 * @param qual - The qualification information to create, excluding the ID which will be generated by the database
 * @param client - Optional database client to use for the transaction
 * @returns The created qualification information, including the generated ID
 */
export const createQualification = async (
  qual: Omit<QualificationInfo, 'id'>,
  client?: PoolClient
): Promise<QualificationInfo> => {
  console.info('Creating qualification with data:', qual);
  const db = client || pool;
  const res = await db.query(
    `
      INSERT INTO qualification (
        "eventId",
        "teamId",
        "name",
        "errorMessage"
      )
      VALUES ($1, $2, $3, $4)
      RETURNING
        "id",
        "eventId",
        "teamId",
        "name",
        "errorMessage"
    `,
    [qual.eventId, qual.teamId, qual.name, qual.errorMessage]
  );
  const created = rowToQualification(res.rows[0]);
  await logQualification('qualification.created', created, client);
  return created;
};

/**
 * Updates an existing qualification in the database.
 * @param qualification - The updated qualification information
 * @param client - Optional database client to use for the transaction
 * @returns The updated qualification information after saving to the database
 */
export const updateQualification = async (
  qualification: QualificationInfo,
  client?: PoolClient
): Promise<QualificationInfo> => {
  console.info(`Updating qualification ${qualification.id} with data:`, qualification);
  const db = client || pool;
  const previous = await getQualificationForLog(db, qualification.id);
  const res = await db.query(
    `
      UPDATE qualification
      SET
        "eventId" = $1,
        "teamId" = $2,
        "name" = $3,
        "errorMessage" = $4
      WHERE id = $5
      RETURNING
        "id",
        "eventId",
        "teamId",
        "name",
        "errorMessage"
    `,
    [
      qualification.eventId,
      qualification.teamId,
      qualification.name,
      qualification.errorMessage,
      qualification.id
    ]
  );
  const updated = rowToQualification(res.rows[0]);
  if (previous) {
    // Teams by name, so the entry still reads correctly after a team is renamed or deleted
    const teamIds = [previous.teamId, updated.teamId].filter((id): id is TeamId => Boolean(id));
    const teamNames = new Map<string, string>(
      teamIds.length > 0
        ? (
            await db.query(`SELECT id, name FROM team WHERE id = ANY($1::uuid[])`, [teamIds])
          ).rows.map((row) => [row.id, row.name])
        : []
    );
    const changes = diffRecords(previous, updated, {
      name: 'value',
      team: (q) => (q.teamId ? (teamNames.get(q.teamId) ?? q.teamId) : null),
      errorMessage: 'changedOnly'
    });
    // A save that changed nothing isn't worth a log entry
    if (changes.length > 0) {
      await logQualification('qualification.updated', updated, client, { details: { changes } });
    }
  }
  return updated;
};

/**
 * Deletes a qualification from the database.
 * @param qualificationId - The ID of the qualification to delete
 * @param client - Optional database client to use for the transaction
 * @returns A promise that resolves when the deletion is complete
 */
export const deleteQualification = async (
  qualificationId: QualificationId,
  client?: PoolClient
): Promise<void> => {
  console.info(`Deleting qualification with id ${qualificationId}`);
  const db = client || pool;
  // Logged first, while its name and team can still be looked up. Deleting it also drops it
  // from shifts' requirements and from users who held it, so record how many of each.
  const qualification = await getQualificationForLog(db, qualificationId);
  if (qualification) {
    const { rows } = await db.query(
      `SELECT
         (SELECT count(*) FROM requirement WHERE "qualificationId" = $1)::int AS "shiftCount",
         (SELECT count(*) FROM user_qualification WHERE "qualificationId" = $1)::int AS "holderCount"`,
      [qualificationId]
    );
    await logQualification('qualification.deleted', qualification, client, { details: rows[0] });
  }
  await db.query('DELETE FROM qualification WHERE id = $1', [qualificationId]);

  // Shift requirement removal handled by DELETE CASCADE
  // User Qualification removal handled by DELETE CASCADE
};

/**
 * Assigns a qualification to multiple users in the database.
 * @param qualificationId - The ID of the qualification to assign
 * @param userIds - The IDs of the users to assign the qualification to
 * @param client - Optional database client to use for the transaction
 * @returns A promise that resolves when the assignment is complete
 */
export const assignQualificationToUsers = async (
  qualificationId: QualificationId,
  userIds: UserId[],
  client?: PoolClient
): Promise<void> => {
  console.info(`Assigning qualification ${qualificationId} to users ${userIds.toString()}`);
  if (userIds.length === 0) {
    return;
  }
  const db = client || pool;
  const placeholders = userIds
    .map((_, index) => {
      const base = index * 2;
      return `($${base + 1}, $${base + 2})`;
    })
    .join(', ');
  const params = userIds.flatMap((userId) => [userId, qualificationId]);
  const result = await db.query(
    `
      INSERT INTO "user_qualification" ("userId", "qualificationId")
      VALUES ${placeholders}
      ON CONFLICT ("userId", "qualificationId") DO NOTHING
      RETURNING "userId"
    `,
    params
  );
  // Only users who didn't already hold it
  if (result.rows.length > 0) {
    const qualification = await getQualificationForLog(db, qualificationId);
    if (qualification) {
      for (const { userId } of result.rows) {
        await logQualification('qualification.granted', qualification, client, { userId });
      }
    }
  }
};

/**
 * Removes a qualification assignment from a user in the database.
 * @param qualificationId - The ID of the qualification to remove
 * @param userId - The ID of the user to remove the qualification from
 * @param client - Optional database client to use for the transaction
 * @returns A promise that resolves when the removal is complete
 */
export const removeQualificationFromUser = async (
  qualificationId: QualificationId,
  userId: UserId,
  client?: PoolClient
): Promise<void> => {
  console.info(`Removing qualification ${qualificationId} from user ${userId}`);
  const db = client || pool;
  const result = await db.query(
    `
      DELETE FROM "user_qualification"
      WHERE "userId" = $1 AND "qualificationId" = $2
      RETURNING "userId"
    `,
    [userId, qualificationId]
  );
  if (result.rows.length > 0) {
    const qualification = await getQualificationForLog(db, qualificationId);
    if (qualification) {
      await logQualification('qualification.revoked', qualification, client, { userId });
    }
  }
};
