/**
 * Service for managing shifts in the database
 *
 * 'shift' table schema:
 * - id: UUID (primary key)
 * - teamId: UUID (foreign key to team)
 * - title: string
 * - description: string
 * - eventDay: smallint (day of event, e.g. 0 for first day)
 * - startTime: time (without timezone)
 * - durationHours: numeric(7,2) (quarter-hour increments)
 * - minVolunteers: smallint
 * - maxVolunteers: smallint
 * - isActive: boolean
 * - allowOverlap: boolean (skipped by the signup overlap check)
 * - createdAt: timestamptz
 * - updatedAt: timestamptz
 *
 * 'requirement' table schema:
 * - id: UUID (primary key)
 * - shiftId: UUID (foreign key to shift)
 * - qualificationId: UUID (foreign key to qualification)
 * - createdAt: timestamptz
 * - updatedAt: timestamptz
 *
 * @since 2026-02-28
 * @author Michael Townsend <@continuities>
 */

import { logActivity } from '@/service/activity-service';
import pool from '@/db';
import { eventDayToDate, stringToTime } from '@/utils/datetime';
import { diffShifts, type ShiftChange } from '@/utils/shift-diff';
import { PoolClient } from 'pg';
import { cache } from 'react';

const rowToShift = (row: any): ShiftInfo => ({
  id: row.id,
  teamId: row.teamId,
  title: row.title,
  description: row.description ?? '',
  eventDay: row.eventDay,
  startTime: stringToTime(row.startTime),
  durationHours: Number(row.durationHours),
  volunteerHours: row.volunteerHours === null ? undefined : Number(row.volunteerHours),
  minVolunteers: row.minVolunteers,
  maxVolunteers: row.maxVolunteers,
  isActive: row.isActive,
  allowOverlap: row.allowOverlap ?? false,
  requirements: []
});

const rowsToShifts = (rows: any[]): ShiftInfo[] => {
  const shiftsMap = new Map<ShiftId, ShiftInfo>();

  rows.forEach((row) => {
    if (!shiftsMap.has(row.id)) {
      const shift = rowToShift(row);
      shift.requirements = [];
      shiftsMap.set(row.id, shift);
    }

    const shift = shiftsMap.get(row.id)!;

    if (row.qualificationId && !shift.requirements.includes(row.qualificationId)) {
      shift.requirements.push(row.qualificationId);
    }
  });

  return Array.from(shiftsMap.values());
};

const SHIFT_QUERY = `
  SELECT 
    s."id",
    s."teamId", 
    s."title", 
    s."description",
    s."eventDay", 
    s."startTime", 
    s."durationHours",
    s."volunteerHours",
    s."minVolunteers",
    s."maxVolunteers",
    s."isActive",
    s."allowOverlap",
    r."qualificationId"
  FROM shift s
  LEFT JOIN requirement r ON s.id = r."shiftId"
`;

/**
 * Fetches a shift by its ID from the database.
 * @param shiftId - The ID of the shift to fetch.
 * @return A ShiftInfo object if found, or null if no shift with the given ID exists.
 */
export const getShiftById = cache(async (shiftId: ShiftId): Promise<ShiftInfo | null> => {
  const result = await pool.query(
    `
    ${SHIFT_QUERY}
    WHERE s.id = $1`,
    [shiftId]
  );
  if (result.rows.length === 0) {
    return null;
  }
  return rowsToShifts(result.rows)[0];
});

/**
 * Fetches a list of all shifts from the database.
 * @param teamId - The ID of the team to fetch shifts for.
 * @return An array of ShiftInfo objects.
 */
export const getShiftsForTeam = cache(async (teamId: TeamId): Promise<ShiftInfo[]> => {
  const result = await pool.query(
    `
    ${SHIFT_QUERY}
    WHERE "teamId" = $1`,
    [teamId]
  );
  return rowsToShifts(result.rows);
});

/**
 * Fetches a list of shifts for multiple teams from the database.
 * @param teamIds - An array of team IDs to fetch shifts for.
 * @return An object mapping team IDs to arrays of ShiftInfo objects.
 */
export const getShiftsForTeams = cache(
  async (teamIds: TeamId[]): Promise<Record<TeamId, ShiftInfo[]>> => {
    if (teamIds.length === 0) {
      return {};
    }
    const result = await pool.query(
      `
      ${SHIFT_QUERY}
      WHERE "teamId" = ANY($1)
      ORDER BY s."eventDay", s."startTime"
      `,
      [teamIds]
    );
    const shifts = rowsToShifts(result.rows);
    const shiftsByTeam = shifts.reduce(
      (acc, shift) => {
        if (!acc[shift.teamId]) {
          acc[shift.teamId] = [];
        }
        acc[shift.teamId].push(shift);
        return acc;
      },
      {} as Record<TeamId, ShiftInfo[]>
    );
    return shiftsByTeam;
  }
);

/**
 * Fetches a list of shifts for a given event, filtered by the provided criteria.
 * @param eventId - The ID of the event to fetch shifts for.
 * @param filters - A ShiftFilters object
 * @return An array of ShiftInfo objects that match the filter criteria.
 */
export const getFilteredShiftsForEvent = cache(
  async (eventId: EventId, filters: ShiftFilters): Promise<ShiftInfo[]> => {
    const { searchQuery, teamId } = filters;

    const params = [eventId];
    const whereClauses = [`t."eventId" = $${params.length}`];

    if (teamId) {
      params.push(teamId);
      whereClauses.push(`s."teamId" = $${params.length}`);
    }

    if (searchQuery) {
      params.push(`%${searchQuery}%`);
      whereClauses.push(`s."title" ILIKE $${params.length}`);
      whereClauses.push(`s."description" ILIKE $${params.length}`);
    }

    const result = await pool.query(
      `
      ${SHIFT_QUERY}
      JOIN team t ON s."teamId" = t.id
      WHERE ${whereClauses.join(' AND ')}
      ORDER BY s."eventDay", s."startTime"
      `,
      params
    );
    return rowsToShifts(result.rows);
  }
);

/**
 * Fetches a list of all shifts for a given event
 * @param eventId - The ID of the event to fetch shifts for.
 * @return An array of ShiftInfo objects.
 */
export const getShiftsForEvent = cache(async (eventId: EventId): Promise<ShiftInfo[]> => {
  const result = await pool.query(
    `
    ${SHIFT_QUERY}
    JOIN team t ON s."teamId" = t.id
    WHERE t."eventId" = $1
    ORDER BY s."eventDay", s."startTime"
    `,
    [eventId]
  );
  return rowsToShifts(result.rows);
});

//Helper for inserting requirements
const insertShiftRequirements = async (
  db: PoolClient | typeof pool,
  shiftId: ShiftId,
  requirements: QualificationId[] = []
) => {
  for (const qualificationId of requirements) {
    await db.query(
      `
      INSERT INTO requirement (
        "shiftId",
        "qualificationId"
      )
      VALUES ($1, $2)
      ON CONFLICT ("shiftId", "qualificationId") DO NOTHING
      `,
      [shiftId, qualificationId]
    );
  }
};

/**
 * What changed in a shift, with days as dates and requirements as qualification names, so
 * the log still reads correctly if the event moves or a qualification is renamed or deleted.
 */
const getShiftChangesForLog = async (
  db: PoolClient | typeof pool,
  previous: ShiftInfo,
  next: ShiftInfo,
  eventId: EventId | null | undefined
): Promise<ShiftChange[]> => {
  const eventStart = eventId
    ? (await db.query(`SELECT "startDate" FROM event WHERE id = $1`, [eventId])).rows[0]?.startDate
    : undefined;
  const qualificationIds = [
    ...new Set([...(previous.requirements ?? []), ...(next.requirements ?? [])])
  ];
  const names = new Map<string, string>(
    qualificationIds.length > 0
      ? (
          await db.query(`SELECT id, name FROM qualification WHERE id = ANY($1::uuid[])`, [
            qualificationIds
          ])
        ).rows.map((row) => [row.id, row.name])
      : []
  );
  return diffShifts(previous, next, {
    dayLabel: eventStart
      ? (day) => eventDayToDate(new Date(eventStart), day).toISOString().slice(0, 10)
      : undefined,
    qualificationName: (id) => names.get(id) ?? id
  });
};

const getEventIdForTeam = async (
  db: PoolClient | typeof pool,
  teamId: TeamId
): Promise<EventId | null> => {
  const result = await db.query(
    `
    SELECT "eventId"
    FROM team
    WHERE id = $1
    `,
    [teamId]
  );
  return result.rows[0]?.eventId ?? null;
};

const syncShiftDescriptionsByTitleInEvent = async (
  db: PoolClient | typeof pool,
  eventId: EventId,
  title: string,
  description: string
): Promise<void> => {
  await db.query(
    `
    UPDATE shift s
    SET
      "description" = $3,
      "updatedAt" = NOW()
    FROM team t
    WHERE s."teamId" = t.id
      AND t."eventId" = $1
      AND s."title" = $2
    `,
    [eventId, title, description]
  );
};

/**
 * Creates a new shift in the database.
 * @param shift - The shift data, excluding the ID.
 * @param client - Optional database client for transaction support.
 * @return The newly created ShiftInfo object, including its ID.
 */
export const createShift = async (
  shift: Omit<ShiftInfo, 'id'>,
  client?: PoolClient
): Promise<ShiftInfo> => {
  const db = client || pool;
  const useTransaction = !client;

  if (useTransaction) {
    await db.query('BEGIN');
  }

  try {
    const result = await db.query(
      `
      INSERT INTO shift (
        "teamId",
        "title",
        "description",
        "eventDay",
        "startTime",
        "durationHours",
        "volunteerHours",
        "minVolunteers",
        "maxVolunteers",
        "isActive",
        "allowOverlap"
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      RETURNING 
        "id",
        "teamId",
        "title",
        "description",
        "eventDay",
        "startTime",
        "durationHours",
        "volunteerHours",
        "minVolunteers",
        "maxVolunteers",
        "isActive",
        "allowOverlap"
      `,
      [
        shift.teamId,
        shift.title,
        shift.description ?? '',
        shift.eventDay,
        shift.startTime,
        shift.durationHours,
        shift.volunteerHours ?? null,
        shift.minVolunteers,
        shift.maxVolunteers,
        shift.isActive,
        shift.allowOverlap ?? false
      ]
    );

    const newShift = rowToShift(result.rows[0]);

    await insertShiftRequirements(db, newShift.id, shift.requirements);
    newShift.requirements = shift.requirements ?? [];

    const eventId = await getEventIdForTeam(db, shift.teamId);
    if (eventId) {
      await syncShiftDescriptionsByTitleInEvent(db, eventId, shift.title, shift.description ?? '');
    }

    await logActivity({ type: 'shift.created', shiftId: newShift.id }, client);

    if (useTransaction) {
      await db.query('COMMIT');
    }

    console.info('Created new shift:', newShift);
    return newShift;
  } catch (error) {
    if (useTransaction) {
      await db.query('ROLLBACK');
    }

    throw error;
  }
};

/**
 * Updates an existing shift in the database.
 * @param shift - The shift data to update, including its ID.
 * @param client - Optional database client for transaction support.
 * @returns The updated ShiftInfo object.
 */
export const updateShift = async (shift: ShiftInfo, client?: PoolClient): Promise<ShiftInfo> => {
  const db = client || pool;
  const useTransaction = !client;

  if (useTransaction) {
    await db.query('BEGIN');
  }

  try {
    // The whole shift as it was, for the activity log's list of changes
    const previousShiftResult = await db.query(`${SHIFT_QUERY} WHERE s.id = $1`, [shift.id]);
    const previousShift: ShiftInfo | undefined = rowsToShifts(previousShiftResult.rows)[0];

    const result = await db.query(
      `
      UPDATE shift SET 
        "title" = $2,
        "description" = $3,
        "eventDay" = $4,
        "startTime" = $5,
        "durationHours" = $6,
        "volunteerHours" = $7,
        "minVolunteers" = $8,
        "maxVolunteers" = $9,
        "isActive" = $10,
        "allowOverlap" = $11,
        "updatedAt" = NOW()
      WHERE id = $1
      RETURNING
        "id",
        "teamId",
        "title",
        "description",
        "eventDay",
        "startTime",
        "durationHours",
        "volunteerHours",
        "minVolunteers",
        "maxVolunteers",
        "isActive",
        "allowOverlap"
      `,
      [
        shift.id,
        shift.title,
        shift.description ?? '',
        shift.eventDay,
        shift.startTime,
        shift.durationHours,
        shift.volunteerHours ?? null,
        shift.minVolunteers,
        shift.maxVolunteers,
        shift.isActive,
        shift.allowOverlap ?? false
      ]
    );

    const updatedShift = rowToShift(result.rows[0]);

    await db.query(
      `
      DELETE FROM requirement
      WHERE "shiftId" = $1
      `,
      [updatedShift.id]
    );

    await insertShiftRequirements(db, updatedShift.id, shift.requirements);

    updatedShift.requirements = shift.requirements ?? [];

    const eventId = await getEventIdForTeam(db, updatedShift.teamId);
    if (eventId) {
      await syncShiftDescriptionsByTitleInEvent(db, eventId, shift.title, shift.description ?? '');

      // If the title changed, keep the old title group synchronized as well.
      if (previousShift?.title && previousShift.title !== shift.title) {
        const previousTitleDescriptionResult = await db.query(
          `
          SELECT s."description"
          FROM shift s
          JOIN team t ON s."teamId" = t.id
          WHERE t."eventId" = $1
            AND s."title" = $2
          ORDER BY s."updatedAt" DESC
          LIMIT 1
          `,
          [eventId, previousShift.title]
        );

        const previousTitleDescription = previousTitleDescriptionResult.rows[0]?.description;
        if (typeof previousTitleDescription === 'string') {
          await syncShiftDescriptionsByTitleInEvent(
            db,
            eventId,
            previousShift.title,
            previousTitleDescription
          );
        }
      }
    }

    const changes = previousShift
      ? await getShiftChangesForLog(db, previousShift, updatedShift, eventId)
      : [];
    // A save that changed nothing isn't worth a log entry
    if (!previousShift || changes.length > 0) {
      await logActivity(
        { type: 'shift.updated', shiftId: updatedShift.id, details: { changes } },
        client
      );
    }

    if (useTransaction) {
      await db.query('COMMIT');
    }

    console.info('Updated shift:', updatedShift);
    return updatedShift;
  } catch (error) {
    if (useTransaction) {
      await db.query('ROLLBACK');
    }

    throw error;
  }
};

/**
 * Deletes an shift from the database.
 * @param shiftId - The ID of the shift to delete.
 * @param client - Optional database client for transaction support.
 */
export const deleteShift = async (shiftId: ShiftId, client?: PoolClient): Promise<void> => {
  const db = client || pool;
  // Logged first, while the shift's title and team can still be looked up
  await logActivity({ type: 'shift.deleted', shiftId }, client);
  // Requirements will be automatically deleted due to ON DELETE CASCADE
  await db.query('DELETE FROM shift WHERE id = $1', [shiftId]);
  console.info('Deleted shift with id:', shiftId);
};

/**
 * Gets a lock for a particular shift
 * @param shiftId - The ID of the shift to lock on
 * @param client - database client for transaction support
 */
export const getShiftLock = async (shiftId: ShiftId, client: PoolClient): Promise<void> => {
  await client.query(`SELECT id FROM shift WHERE id = $1 FOR UPDATE`, [shiftId]);
};

/**
 * Serialises signups for a single volunteer until the transaction ends, so two concurrent
 * signups by the same person can't both pass the overlap check.
 * @param volunteerId - The ID of the volunteer
 * @param client - Database client for the current transaction
 */
export const getVolunteerSignupLock = async (
  volunteerId: UserId,
  client: PoolClient
): Promise<void> => {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('shift-signup:' || $1))`, [
    volunteerId
  ]);
};

/**
 * Finds shifts in the same event that the volunteer is already signed up for and that
 * overlap the given shift in time. Shifts that only touch (one ends as the other starts)
 * are not overlaps.
 * @param shiftId - The ID of the shift being signed up for
 * @param volunteerId - The ID of the volunteer
 * @param client - Optional database client for transaction support
 * @returns The overlapping shifts' IDs and titles
 */
export const getOverlappingShiftsForVolunteer = async (
  shiftId: ShiftId,
  volunteerId: UserId,
  client?: PoolClient
): Promise<Pick<ShiftInfo, 'id' | 'title' | 'eventDay' | 'startTime' | 'durationHours'>[]> => {
  const db = client || pool;
  // Offset from the start of the event: eventDay days + startTime, end = start + durationHours
  const result = await db.query(
    `
    WITH timed AS (
      SELECT
        s.id,
        s.title,
        s."allowOverlap",
        s."eventDay",
        s."startTime",
        s."durationHours",
        t."eventId",
        s."eventDay" * interval '1 day' + s."startTime"::interval AS starts,
        s."eventDay" * interval '1 day' + s."startTime"::interval
          + s."durationHours"::float8 * interval '1 hour' AS ends
      FROM shift s
      JOIN team t ON t.id = s."teamId"
    )
    SELECT o.id, o.title, o."eventDay", o."startTime", o."durationHours"
    FROM timed target
    JOIN timed o ON o."eventId" = target."eventId" AND o.id <> target.id
    JOIN shift_volunteer sv ON sv.shift_id = o.id AND sv.user_id = $2
    WHERE target.id = $1
      -- Either shift may be held alongside others (e.g. on-call)
      AND NOT target."allowOverlap"
      AND NOT o."allowOverlap"
      AND o.starts < target.ends
      AND target.starts < o.ends
    ORDER BY o.starts
    `,
    [shiftId, volunteerId]
  );
  return result.rows.map((row) => ({
    id: row.id,
    title: row.title,
    eventDay: row.eventDay,
    startTime: stringToTime(row.startTime),
    durationHours: Number(row.durationHours)
  }));
};

/**
 * Gets the number of volunteers signed up for a shift
 * @param shiftId - The ID of the shift
 * @param client - Optional database client for transaction support
 * @returns The number of volunteers signed up
 */
export const getShiftSignupCount = async (
  shiftId: ShiftId,
  client?: PoolClient
): Promise<number> => {
  const db = client || pool;
  const result = await db.query(
    `
    SELECT COUNT(*) FROM shift_volunteer WHERE shift_id = $1
    `,
    [shiftId]
  );
  return parseInt(result.rows[0].count, 10);
};

/**
 * Adds a volunteer to a shift in the database
 * @param shiftId - The ID of the shift to add the volunteer to.
 * @param volunteerId - The ID of the volunteer to add to the shift.
 * @param client - Optional database client for transaction support.
 * @returns True if the volunteer was added, false if they were already on the shift.
 */
export const addVolunteerToShift = async (
  shiftId: ShiftId,
  volunteerId: UserId,
  client?: PoolClient
): Promise<boolean> => {
  const db = client || pool;
  const result = await db.query(
    `
    INSERT INTO shift_volunteer (
      "shift_id",
      "user_id"
    ) VALUES ($1, $2)
    ON CONFLICT DO NOTHING
    `,
    [shiftId, volunteerId]
  );
  const added = (result.rowCount ?? 0) > 0;
  if (added) {
    await logActivity({ type: 'shift.volunteer_added', shiftId, userId: volunteerId }, client);
  }
  return added;
};

/**
 * Removes a volunteer from a shift in the database
 * @param shiftId - The ID of the shift to remove the volunteer from.
 * @param volunteerId - The ID of the volunteer to remove from the shift.
 * @param client - Optional database client for transaction support.
 */
export const removeVolunteerFromShift = async (
  shiftId: ShiftId,
  volunteerId: UserId,
  client?: PoolClient
): Promise<void> => {
  const db = client || pool;
  const result = await db.query(
    `
    DELETE FROM shift_volunteer
    WHERE "shift_id" = $1 AND "user_id" = $2
    `,
    [shiftId, volunteerId]
  );
  if ((result.rowCount ?? 0) > 0) {
    await logActivity({ type: 'shift.volunteer_removed', shiftId, userId: volunteerId }, client);
  }
};

/**
 * Fetches a list of shifts that a given volunteer is signed up for.
 * @param eventId - The ID of the event to fetch shifts for.
 * @param volunteerId - The ID of the volunteer to fetch shifts for.
 * @return An array of ShiftInfo objects that the volunteer is signed up for.
 */
export const getShiftsForVolunteer = cache(
  async (eventId: EventId, volunteerId: UserId): Promise<ShiftInfo[]> => {
    console.info(`Fetching shifts for volunteer ${volunteerId} in event ${eventId}`);
    const result = await pool.query(
      `
    ${SHIFT_QUERY}
    JOIN shift_volunteer sv ON s.id = sv.shift_id
    WHERE sv.user_id = $1
    AND s."teamId" IN (
      SELECT id FROM team WHERE "eventId" = $2
    )
    ORDER BY s."eventDay", s."startTime"
    `,
      [volunteerId, eventId]
    );
    return rowsToShifts(result.rows);
  }
);

/**
 * Fetches a list of shifts for multiple volunteers in a given event.
 * @param volunteerIds - An array of volunteer IDs to fetch shifts for.
 * @params filter - An object containing optional filters
 * @params filter.event - An EventInfo object to filter shifts by event
 * @params filter.team - A TeamInfo object to filter shifts by team
 * @return An object mapping volunteer IDs to arrays of ShiftInfo objects
 */
export const getShiftsForVolunteers = cache(
  async (
    volunteerIds: UserId[],
    filter: { event?: EventInfo; team?: TeamInfo }
  ): Promise<Record<UserId, ShiftInfo[]>> => {
    if (volunteerIds.length === 0) {
      return {};
    }

    const values: any[] = [volunteerIds];
    const filterClauses = [];
    if (filter?.event) {
      values.push(filter.event.id);
      filterClauses.push(
        `
          AND s."teamId" IN (
            SELECT id FROM team WHERE "eventId" = $${values.length}
          )
        `
      );
    }
    if (filter?.team) {
      values.push(filter.team.id);
      filterClauses.push(`AND s."teamId" = $${values.length}`);
    }

    const result = await pool.query(
      `
    SELECT 
      s."id",
      s."teamId", 
      s."title", 
      s."description",
      s."eventDay", 
      s."startTime", 
      s."durationHours",
      s."volunteerHours",
      s."minVolunteers",
      s."maxVolunteers",
      s."isActive",
      s."allowOverlap",
      r."qualificationId",
      sv."user_id"
    FROM shift s
    LEFT JOIN requirement r ON s.id = r."shiftId"
    JOIN shift_volunteer sv ON s.id = sv.shift_id
    WHERE sv.user_id = ANY($1)
    ${filterClauses.join(' ')}
    ORDER BY s."eventDay", s."startTime"
    `,
      values
    );
    const shifts = rowsToShifts(result.rows);
    const shiftMap = new Map<ShiftId, ShiftInfo>(shifts.map((s) => [s.id, s]));
    const volunteerShifts: Record<UserId, ShiftInfo[]> = {};
    for (const row of result.rows) {
      const volunteerId = row.user_id;
      if (!volunteerShifts[volunteerId]) {
        volunteerShifts[volunteerId] = [];
      }
      const shift = shiftMap.get(row.id);
      if (shift) {
        volunteerShifts[volunteerId].push(shift);
      }
    }
    return volunteerShifts;
  }
);

/**
 * Fetches the total number of hours a given volunteer is signed up for in a given event.
 * @param eventId - The ID of the event to fetch hours for.
 * @param volunteerIds - An array of volunteer IDs to fetch hours for.
 * @return An object mapping volunteer IDs to total hours signed up for.
 */
export const getHoursForVolunteers = cache(
  async (eventId: EventId, volunteerIds: UserId[]): Promise<Record<UserId, number>> => {
    if (volunteerIds.length === 0) {
      return {};
    }

    const result = await pool.query(
      `
      SELECT
      sv.user_id,
      SUM(COALESCE(s."volunteerHours", s."durationHours")) AS total_hours
      FROM shift_volunteer sv
      JOIN shift s ON sv.shift_id = s.id
      WHERE sv.user_id = ANY($1)
      AND s."teamId" IN (
        SELECT id FROM team WHERE "eventId" = $2
      )
      GROUP BY sv.user_id
      `,
      [volunteerIds, eventId]
    );
    const hours: Record<UserId, number> = {};
    for (const row of result.rows) {
      hours[row.user_id] = Number(row.total_hours);
    }
    return hours;
  }
);

/**
 * Fetches shifts in an event that were imported from pretalx, keyed by their pretalx ref.
 * @param eventId - The ID of the event.
 * @return A map of pretalx ref ("<submission code>#<slot index>") to ShiftInfo.
 */
export const getPretalxShiftsForEvent = async (
  eventId: EventId
): Promise<Map<string, ShiftInfo>> => {
  const result = await pool.query(
    `
    SELECT 
      s."id",
      s."teamId", 
      s."title", 
      s."description",
      s."eventDay", 
      s."startTime", 
      s."durationHours",
      s."volunteerHours",
      s."minVolunteers",
      s."maxVolunteers",
      s."isActive",
      s."allowOverlap",
      s."pretalxRef",
      r."qualificationId"
    FROM shift s
    LEFT JOIN requirement r ON s.id = r."shiftId"
    JOIN team t ON s."teamId" = t.id
    WHERE t."eventId" = $1
      AND s."pretalxRef" IS NOT NULL
    `,
    [eventId]
  );
  const shifts = rowsToShifts(result.rows);
  const refById = new Map<ShiftId, string>(
    result.rows.map((row) => [row.id as ShiftId, row.pretalxRef as string])
  );
  return new Map(shifts.map((shift) => [refById.get(shift.id)!, shift]));
};

/**
 * Links a shift to a pretalx talk slot.
 * @param shiftId - The ID of the shift.
 * @param pretalxRef - "<submission code>#<slot index>"
 * @param client - Optional database client for transaction support.
 */
export const setShiftPretalxRef = async (
  shiftId: ShiftId,
  pretalxRef: string,
  client?: PoolClient
): Promise<void> => {
  const db = client || pool;
  await db.query(`UPDATE shift SET "pretalxRef" = $2 WHERE id = $1`, [shiftId, pretalxRef]);
};
