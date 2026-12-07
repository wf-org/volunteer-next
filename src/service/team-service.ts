/**
 * Service for managing teams in the database
 * @since 2025-11-16
 * @author Michael Townsend <@continuities>
 */

import pool from '@/db';
import { logActivity } from '@/service/activity-service';
import { diffRecords, TEAM_FIELDS } from '@/utils/record-diff';
import { PoolClient } from 'pg';
import { cache } from 'react';

const rowToTeam = (row: any): TeamInfo => ({
  id: row.id,
  eventId: row.eventId,
  slug: row.slug,
  name: row.name,
  description: row.description,
  contactAddress: row.contactAddress
});

/**
 * Get all teams for a specific event
 * @param eventId - The ID of the event
 * @returns A list of teams associated with the event
 */
export const getTeamsForEvent = cache(async (eventId: EventId): Promise<TeamInfo[]> => {
  const res = await pool.query(
    `
    SELECT 
      id, 
      "eventId",
      slug,
      name,
      description,
      "contactAddress"
      FROM team
    WHERE "eventId" = $1
    ORDER BY lower(name)
     `,
    [eventId]
  );
  return res.rows.map(rowToTeam);
});

/**
 * Get teams for multiple events at once
 * @param eventIds - An array of event IDs
 * @returns A list of teams associated with the events
 */
export const getTeamsForEvents = cache(async (eventIds: EventId[]): Promise<TeamInfo[]> => {
  if (eventIds.length === 0) {
    return [];
  }
  const res = await pool.query(
    `
    SELECT
      id,
      "eventId",
      slug,
      name,
      description,
      "contactAddress"
    FROM team
    WHERE "eventId" = ANY($1)
    `,
    [eventIds]
  );
  return res.rows.map(rowToTeam);
});

/**
 * Fetches a list of teams for a specific event, applying optional filters
 * @param eventId - The ID of the event to fetch teams for
 * @param filters - A TeamFilters object
 * @return An array of TeamInfo objects matching the filters
 */
export const getFilteredTeamsForEvent = cache(
  async (eventId: EventId, filters: TeamFilters): Promise<TeamInfo[]> => {
    const { searchQuery } = filters;
    const params = [eventId];
    const whereClauses = [`"eventId" = $${params.length}`];
    if (searchQuery) {
      params.push(`%${searchQuery}%`);
      whereClauses.push(`(name ILIKE $${params.length} OR description ILIKE $${params.length})`);
    }

    const res = await pool.query(
      `
      SELECT
        id,
        "eventId",
        slug,
        name,
        description,
        "contactAddress"
      FROM team
      WHERE ${whereClauses.join(' AND ')}
      ORDER BY lower(name)
      `,
      params
    );
    return res.rows.map(rowToTeam);
  }
);

/**
 * Fetches a list of all teams from the database.
 * @return An array of TeamInfo objects.
 */
export const getAllTeams = cache(async (): Promise<TeamInfo[]> => {
  const result = await pool.query(
    `
    SELECT
      id,
      "eventId",
      slug,
      name,
      description,
      "contactAddress"
    FROM team
    `
  );
  return result.rows.map(rowToTeam);
});

/**
 * Get a team by its slug within a specific event
 * @param eventSlug - The url slug of the event
 * @param teamSlug - The url slug of the team
 * @returns The team information or null if not found
 */
export const getTeamBySlug = cache(
  async (eventSlug: UrlSlug, teamSlug: UrlSlug): Promise<TeamInfo | null> => {
    const result = await pool.query(
      `
      SELECT
        t.id,
        t."eventId",
        t.slug,
        t.name,
        t.description,
        t."contactAddress"
      FROM team t
      JOIN event e ON t."eventId" = e.id
      WHERE e.slug = $1 AND t.slug = $2
      `,
      [eventSlug, teamSlug]
    );
    if (result.rowCount === 0) {
      return null;
    }
    return rowToTeam(result.rows[0]);
  }
);

/**
 * Get a team by its ID
 * @param id - The ID of the team
 * @returns The team information or null if not found
 */
export const getTeamById = cache(async (id: TeamId): Promise<TeamInfo | null> => {
  const result = await pool.query(
    `
    SELECT
      id,
      "eventId",
      slug,
      name,
      description,
      "contactAddress"
    FROM team
    WHERE id = $1
    `,
    [id]
  );
  if (result.rowCount === 0) {
    return null;
  }
  return rowToTeam(result.rows[0]);
});

/**
 * Get teams by their IDs
 * @param teamIds - An array of team IDs
 * @returns A list of teams matching the provided IDs
 */
export const getTeamsById = cache(async (teamIds: TeamId[]): Promise<TeamInfo[]> => {
  if (teamIds.length === 0) {
    return [];
  }
  const result = await pool.query(
    `
    SELECT
      id,
      "eventId",
      slug,
      name,
      description,
      "contactAddress"
    FROM team
    WHERE id = ANY($1)
    `,
    [teamIds]
  );
  return result.rows.map(rowToTeam);
});

/**
 * Create a new team in the database
 * @param team - The team information to create, minus id
 * @param client - Optional database client for transaction
 * @returns The created team information, with id populated
 */
export const createTeam = async (
  team: Omit<TeamInfo, 'id'>,
  client?: PoolClient
): Promise<TeamInfo> => {
  const db = client || pool;
  const result = await db.query(
    `
    INSERT INTO team (
      "eventId",
      slug,
      name,
      description,
      "contactAddress"
    )
    VALUES ($1, $2, $3, $4, $5)
    RETURNING id, "eventId", slug, name, description, "contactAddress"`,
    [team.eventId, team.slug, team.name, team.description, team.contactAddress]
  );
  const created = rowToTeam(result.rows[0]);
  await logActivity({ type: 'team.created', eventId: created.eventId, teamId: created.id }, client);
  return created;
};

/**
 * Update an existing team in the database
 * @param team - The team information to update
 * @param client - Optional database client for transaction
 * @returns The updated team information
 */
export const updateTeam = async (team: TeamInfo, client?: PoolClient): Promise<TeamInfo> => {
  const db = client || pool;
  // The team as it was, for the activity log's list of changes
  const previousResult = await db.query(
    `SELECT id, "eventId", slug, name, description, "contactAddress" FROM team WHERE id = $1`,
    [team.id]
  );
  const previous = previousResult.rows[0] ? rowToTeam(previousResult.rows[0]) : undefined;
  const result = await db.query(
    `
    UPDATE team
    SET 
      "eventId" = $1,
      slug = $2,
      name = $3,
      description = $4,
      "contactAddress" = $5
    WHERE id = $6
    RETURNING id, "eventId", slug, name, description, "contactAddress"
    `,
    [team.eventId, team.slug, team.name, team.description, team.contactAddress, team.id]
  );
  const updated = rowToTeam(result.rows[0]);
  const changes = previous ? diffRecords(previous, updated, TEAM_FIELDS) : [];
  // A save that changed nothing isn't worth a log entry
  if (!previous || changes.length > 0) {
    await logActivity(
      { type: 'team.updated', eventId: updated.eventId, teamId: updated.id, details: { changes } },
      client
    );
  }
  return updated;
};

/**
 * Delete a team by its ID
 * @param id - The ID of the team to delete
 * @returns A promise that resolves when the team is deleted
 */
export const deleteTeam = async (id: TeamId): Promise<void> => {
  // Logged first, while the team's name can still be looked up. Its shifts, team-lead
  // roles and team qualifications go with it (ON DELETE CASCADE), so record how many.
  const { rows } = await pool.query(
    `SELECT t."eventId",
       (SELECT count(*) FROM shift WHERE "teamId" = t.id)::int AS "shiftCount",
       (SELECT count(*) FROM shift_volunteer sv JOIN shift s ON s.id = sv.shift_id
         WHERE s."teamId" = t.id)::int AS "signupCount"
     FROM team t WHERE t.id = $1`,
    [id]
  );
  if (rows[0]) {
    await logActivity({
      type: 'team.deleted',
      eventId: rows[0].eventId,
      teamId: id,
      details: { shiftCount: rows[0].shiftCount, signupCount: rows[0].signupCount }
    });
  }
  await pool.query('DELETE FROM team WHERE id = $1', [id]);
};
