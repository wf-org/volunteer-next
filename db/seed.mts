// Fills a local database with example data for development.
//   npm run db:seed            add the example data (refuses if it is already there)
//   npm run db:seed -- --reset remove the example data first, then add it again
//
// Every seeded account signs in with SEED_PASSWORD (default "volunteer-next") and has an
// @seed.local address, e.g. admin@seed.local. Only seeded rows are touched: the seeded events
// (and, through cascades, their teams, shifts, roles and signups), @seed.local users, and email
// and log entries that mention them.
import { randomUUID } from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';
import pg from 'pg';

const RESET = process.argv.includes('--reset');
const PASSWORD = process.env.SEED_PASSWORD || 'volunteer-next';
const DOMAIN = 'seed.local';
const EVENT_SLUG = 'seed-fest';
const PAST_EVENT_SLUG = 'seed-fest-past';

const connection = process.env.POSTGRES_URL
  ? { connectionString: process.env.POSTGRES_URL }
  : {
      host: process.env.POSTGRES_HOST ?? 'localhost',
      user: process.env.POSTGRES_USER,
      password: process.env.POSTGRES_PASSWORD,
      database: process.env.POSTGRES_DB ?? process.env.POSTGRES_DATABASE,
      port: Number(process.env.POSTGRES_PORT) || 5432
    };

// Refuse anything that looks like a shared database
const host = process.env.POSTGRES_URL
  ? new URL(process.env.POSTGRES_URL).hostname
  : (connection as { host: string }).host;
const isLocal = ['localhost', '127.0.0.1', '::1', 'db'].includes(host) || host.startsWith('/');
if (process.env.NODE_ENV === 'production' || (!isLocal && !process.argv.includes('--force'))) {
  console.error(
    `Refusing to seed ${host}: only local databases are seeded (pass --force to override).`
  );
  process.exit(1);
}

// Small deterministic random generator, so every seed gives the same data
let state = 42;
const random = () => {
  state = (state * 1664525 + 1013904223) % 2 ** 32;
  return state / 2 ** 32;
};
const pick = <T,>(list: T[]): T => list[Math.floor(random() * list.length)];

const addDays = (date: Date, days: number) => {
  const copy = new Date(date);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
};
const toDateString = (date: Date) => date.toISOString().slice(0, 10);
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

const client = new pg.Client(connection);
await client.connect();

try {
  const existing = await client.query(`SELECT 1 FROM event WHERE slug = ANY($1)`, [
    [EVENT_SLUG, PAST_EVENT_SLUG]
  ]);
  if (existing.rowCount && !RESET) {
    console.error('Example data is already there. Run with --reset to replace it.');
    process.exit(1);
  }

  await client.query('BEGIN');

  if (RESET) {
    const users = await client.query(`SELECT id FROM "user" WHERE email LIKE $1`, [`%@${DOMAIN}`]);
    const userIds = users.rows.map((row) => row.id);
    const events = await client.query(`SELECT id FROM event WHERE slug = ANY($1)`, [
      [EVENT_SLUG, PAST_EVENT_SLUG]
    ]);
    const eventIds = events.rows.map((row) => row.id);
    await client.query(
      `DELETE FROM activity_log WHERE "eventId" = ANY($1::uuid[]) OR "userId" = ANY($2) OR "actorId" = ANY($2)`,
      [eventIds, userIds]
    );
    await client.query(`DELETE FROM email WHERE "to" LIKE $1`, [`%@${DOMAIN}`]);
    // Teams, shifts, roles, qualifications and signups go with the event and users (cascade)
    await client.query(`DELETE FROM event WHERE id = ANY($1::uuid[])`, [eventIds]);
    await client.query(`DELETE FROM "user" WHERE id = ANY($1)`, [userIds]);
  }

  // ---- Users ---------------------------------------------------------------------------
  const passwordHash = await hashPassword(PASSWORD);
  const insertUser = async (local: string, name: string, chosenName = name.split(' ')[0]) => {
    const id = randomUUID();
    await client.query(
      `INSERT INTO "user" (id, name, "chosenName", email, "emailVerified") VALUES ($1, $2, $3, $4, true)`,
      [id, name, chosenName, `${local}@${DOMAIN}`]
    );
    await client.query(
      `INSERT INTO account (id, "accountId", "providerId", "userId", password, "updatedAt")
       VALUES ($1, $2, 'credential', $2, $3, now())`,
      [randomUUID(), id, passwordHash]
    );
    return { id, name, chosenName, email: `${local}@${DOMAIN}` };
  };

  const admin = await insertUser('admin', 'Ada Admin');
  const organiser = await insertUser('organiser', 'Olu Organiser');
  const leads = [
    await insertUser('lead.greeters', 'Gina Greet'),
    await insertUser('lead.kitchen', 'Kai Cook'),
    await insertUser('lead.medical', 'Mira Medic'),
    await insertUser('lead.build', 'Bo Builder')
  ];
  const volunteerNames = [
    'Sam Rivera',
    'Alex Chen',
    'Priya Patel',
    'Jordan Lee',
    'Noor Haddad',
    'Tomás García',
    'Hana Sato',
    'Ife Okafor',
    'Luca Rossi',
    'Maya Cohen',
    'Ravi Singh',
    'Elin Berg',
    'Diego Torres',
    'Zoe Martin'
  ];
  const volunteers = [];
  for (const name of volunteerNames) {
    volunteers.push(
      await insertUser(
        name
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[^a-z]+/g, '.'),
        name
      )
    );
  }
  // One volunteer goes by a different name
  await client.query(`UPDATE "user" SET "chosenName" = 'Sammy' WHERE id = $1`, [volunteers[0].id]);

  // ---- Events --------------------------------------------------------------------------
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const start = addDays(today, 30);
  const event = (
    await client.query(
      `INSERT INTO event (name, slug, "startDate", "endDate", "timeFormat", "requiredVolunteerHours")
       VALUES ('Seed Fest', $1, $2, $3, '24h', 6) RETURNING id`,
      [EVENT_SLUG, toDateString(start), toDateString(addDays(start, 3))]
    )
  ).rows[0].id;
  const pastStart = addDays(today, -300);
  const pastEvent = (
    await client.query(
      `INSERT INTO event (name, slug, "startDate", "endDate", "timeFormat", "requiredVolunteerHours", "archivedAt")
       VALUES ('Seed Fest (last year)', $1, $2, $3, '12h', 4, now()) RETURNING id`,
      [PAST_EVENT_SLUG, toDateString(pastStart), toDateString(addDays(pastStart, 2))]
    )
  ).rows[0].id;

  // ---- Teams, qualifications, shifts ----------------------------------------------------
  const teamSpecs = [
    {
      slug: 'greeters',
      name: 'Greeters',
      description: 'Welcome people at the gate, check tickets and hand out maps.',
      shifts: [
        ['Gate', '08:00', 4, 2, 4],
        ['Gate', '12:00', 4, 2, 4],
        ['Gate', '16:00', 4, 2, 4],
        ['Info desk', '10:00', 3, 1, 2]
      ]
    },
    {
      slug: 'kitchen',
      name: 'Kitchen',
      description: 'Prep, cook and serve meals for crew. Closed-toe shoes required.',
      shifts: [
        ['Breakfast prep', '06:30', 3, 2, 3],
        ['Lunch service', '11:30', 3, 3, 5],
        ['Dinner service', '17:00', 3.5, 3, 5],
        ['Dish pit', '19:30', 2, 1, 3]
      ]
    },
    {
      slug: 'medical',
      name: 'Medical',
      description: 'First aid post. Volunteers need the First aid qualification.',
      shifts: [
        ['First aid post', '09:00', 6, 1, 2],
        ['First aid post', '15:00', 6, 1, 2],
        ['Night cover', '21:00', 8, 1, 1]
      ]
    },
    {
      slug: 'build',
      name: 'Build',
      description: 'Set up and strike stages, tents and signage.',
      shifts: [
        ['Stage build', '09:00', 5, 3, 6],
        ['Signage', '13:00', 2.5, 1, 3]
      ]
    }
  ] as const;

  const teams: { id: string; spec: (typeof teamSpecs)[number] }[] = [];
  for (const spec of teamSpecs) {
    const id = (
      await client.query(
        `INSERT INTO team ("eventId", name, slug, description, "contactAddress")
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [event, spec.name, spec.slug, spec.description, `${spec.slug}@${DOMAIN}`]
      )
    ).rows[0].id;
    teams.push({ id, spec });
  }
  const pastTeam = (
    await client.query(
      `INSERT INTO team ("eventId", name, slug, description, "contactAddress")
       VALUES ($1, 'Greeters', 'greeters', 'Gate crew.', $2) RETURNING id`,
      [pastEvent, `greeters@${DOMAIN}`]
    )
  ).rows[0].id;

  const medical = teams.find((team) => team.spec.slug === 'medical')!;
  const firstAid = (
    await client.query(
      `INSERT INTO qualification ("eventId", "teamId", name, "errorMessage")
       VALUES ($1, $2, 'First aid', 'This shift needs a current first aid certificate.') RETURNING id`,
      [event, medical.id]
    )
  ).rows[0].id;

  type SeededShift = {
    id: string;
    title: string;
    teamId: string;
    teamName: string;
    max: number;
    needsFirstAid: boolean;
    /** Minutes from the start of day 0, for keeping signups from overlapping */
    start: number;
    end: number;
  };
  const shifts: SeededShift[] = [];
  for (const team of teams) {
    // Build works before and during the event; everyone else during it
    const days = team.spec.slug === 'build' ? [-1, 0, 3] : [0, 1, 2, 3];
    for (const day of days) {
      for (const [title, startTime, hours, min, max] of team.spec.shifts) {
        const id = (
          await client.query(
            `INSERT INTO shift ("teamId", title, description, "eventDay", "startTime", "durationHours",
               "volunteerHours", "minVolunteers", "maxVolunteers", "isActive")
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true) RETURNING id`,
            [
              team.id,
              title,
              `${title} with the ${team.spec.name} team.`,
              day,
              startTime,
              hours,
              title === 'Night cover' ? hours + 2 : null,
              min,
              max
            ]
          )
        ).rows[0].id;
        const needsFirstAid = team.id === medical.id;
        if (needsFirstAid) {
          await client.query(
            `INSERT INTO requirement ("shiftId", "qualificationId") VALUES ($1, $2)`,
            [id, firstAid]
          );
        }
        const [hh, mm] = startTime.split(':').map(Number);
        const start = day * 24 * 60 + hh * 60 + mm;
        shifts.push({
          id,
          title,
          teamId: team.id,
          teamName: team.spec.name,
          max,
          needsFirstAid,
          start,
          end: start + hours * 60
        });
      }
    }
  }
  const pastShift = (
    await client.query(
      `INSERT INTO shift ("teamId", title, description, "eventDay", "startTime", "durationHours",
         "minVolunteers", "maxVolunteers", "isActive")
       VALUES ($1, 'Gate', 'Gate shift.', 0, '09:00', 4, 2, 4, true) RETURNING id`,
      [pastTeam]
    )
  ).rows[0].id;

  // ---- Roles and qualifications -------------------------------------------------------
  const log: {
    at: Date;
    type: string;
    actorId: string | null;
    userId?: string;
    eventId?: string;
    teamId?: string;
    shiftId?: string;
    details: Record<string, unknown>;
  }[] = [];

  await client.query(`INSERT INTO role ("userId", type) VALUES ($1, 'admin')`, [admin.id]);
  log.push({
    at: hoursAgo(24 * 20),
    type: 'role.added',
    actorId: null,
    userId: admin.id,
    details: { role: { type: 'admin' } }
  });
  await client.query(`INSERT INTO role ("userId", type, "eventId") VALUES ($1, 'organiser', $2)`, [
    organiser.id,
    event
  ]);
  log.push({
    at: hoursAgo(24 * 19),
    type: 'role.added',
    actorId: admin.id,
    userId: organiser.id,
    eventId: event,
    details: { role: { type: 'organiser', eventId: event } }
  });
  for (const [index, lead] of leads.entries()) {
    const team = teams[index];
    await client.query(
      `INSERT INTO role ("userId", type, "eventId", "teamId") VALUES ($1, 'team-lead', $2, $3)`,
      [lead.id, event, team.id]
    );
    log.push({
      at: hoursAgo(24 * 18 - index),
      type: 'role.added',
      actorId: organiser.id,
      userId: lead.id,
      eventId: event,
      teamId: team.id,
      details: {
        role: { type: 'team-lead', eventId: event, teamId: team.id },
        teamName: team.spec.name
      }
    });
  }
  const firstAiders = [volunteers[2], volunteers[7], leads[2]];
  for (const person of firstAiders) {
    await client.query(
      `INSERT INTO user_qualification ("userId", "qualificationId") VALUES ($1, $2)`,
      [person.id, firstAid]
    );
  }

  // ---- Event membership and signups ---------------------------------------------------
  for (const person of [...volunteers, ...leads]) {
    await client.query(`INSERT INTO event_volunteer (event_id, user_id) VALUES ($1, $2)`, [
      event,
      person.id
    ]);
  }

  for (const shift of shifts) {
    log.push({
      at: hoursAgo(24 * 15 + random() * 48),
      type: 'shift.created',
      actorId: pick([organiser.id, ...leads.map((lead) => lead.id)]),
      eventId: event,
      teamId: shift.teamId,
      shiftId: shift.id,
      details: { shiftTitle: shift.title, teamName: shift.teamName }
    });
  }

  // Fill shifts to varied levels: some full, some short, some empty
  const signupsByUser = new Map<string, SeededShift[]>();
  for (const shift of shifts) {
    const pool = shift.needsFirstAid ? firstAiders : volunteers;
    const target = Math.min(shift.max, Math.floor(random() * (shift.max + 2)));
    // Only people who are free then, as the app refuses overlapping signups
    const free = pool.filter((person) =>
      (signupsByUser.get(person.id) ?? []).every(
        (other) => other.end <= shift.start || shift.end <= other.start
      )
    );
    const chosen = new Set<(typeof pool)[number]>();
    while (chosen.size < Math.min(target, free.length)) {
      chosen.add(pick(free));
    }
    for (const person of chosen) {
      await client.query(`INSERT INTO shift_volunteer (shift_id, user_id) VALUES ($1, $2)`, [
        shift.id,
        person.id
      ]);
      signupsByUser.set(person.id, [...(signupsByUser.get(person.id) ?? []), shift]);
      log.push({
        at: hoursAgo(random() * 24 * 10),
        type: 'shift.volunteer_added',
        actorId: random() < 0.85 ? person.id : organiser.id,
        userId: person.id,
        eventId: event,
        teamId: shift.teamId,
        shiftId: shift.id,
        details: { shiftTitle: shift.title, teamName: shift.teamName }
      });
    }
  }

  // A few cancellations: signups that happened and were then undone
  for (const person of volunteers.slice(0, 3)) {
    const shift = pick(shifts.filter((s) => !s.needsFirstAid));
    const when = hoursAgo(random() * 72 + 2);
    for (const [type, at] of [
      ['shift.volunteer_added', new Date(when.getTime() - 3_600_000)],
      ['shift.volunteer_removed', when]
    ] as const) {
      log.push({
        at,
        type,
        actorId: person.id,
        userId: person.id,
        eventId: event,
        teamId: shift.teamId,
        shiftId: shift.id,
        details: { shiftTitle: shift.title, teamName: shift.teamName }
      });
    }
  }

  // Last year's event: a few people on its one shift
  for (const person of volunteers.slice(0, 3)) {
    await client.query(`INSERT INTO shift_volunteer (shift_id, user_id) VALUES ($1, $2)`, [
      pastShift,
      person.id
    ]);
  }

  // ---- Emails --------------------------------------------------------------------------
  const emailed = volunteers.filter((person) => signupsByUser.has(person.id));
  for (const person of emailed.slice(0, 6)) {
    const sentAt = hoursAgo(random() * 24 * 5);
    await client.query(
      `INSERT INTO email ("to", subject, body, "createdAt", "sentAt", template, params)
       VALUES ($1, 'Your shifts for Seed Fest', $2, $3, $4, 'ShiftEmail', $5)`,
      [
        person.email,
        `<p>Hi ${person.chosenName}, here are your shifts for Seed Fest.</p>`,
        new Date(sentAt.getTime() - 15 * 60_000),
        sentAt,
        JSON.stringify({ eventId: event, userId: person.id })
      ]
    );
  }
  // One delayed shift email still waiting, built when the mailer sends it
  const waiting = emailed[6] ?? volunteers[6];
  await client.query(
    `INSERT INTO email (key, "to", template, params, "sendAfter")
     VALUES ($1, $2, 'ShiftEmail', $3, now() + interval '10 minutes')`,
    [
      `ShiftEmail:${EVENT_SLUG}:${waiting.id}`,
      waiting.email,
      JSON.stringify({ eventId: event, userId: waiting.id })
    ]
  );
  // One organiser message that keeps failing
  await client.query(
    `INSERT INTO email ("to", subject, body, retries, "createdAt")
     VALUES ($1, 'Crew briefing on Friday', '<p>Briefing at the main stage, 18:00.</p>', 2, $2)`,
    [volunteers[9].email, hoursAgo(5)]
  );
  // One delayed email dropped because every shift was cancelled
  log.push({
    at: hoursAgo(30),
    type: 'email.dropped',
    actorId: null,
    userId: volunteers[1].id,
    eventId: event,
    details: { template: 'ShiftEmail', to: volunteers[1].email }
  });

  // ---- Activity log ---------------------------------------------------------------------
  for (const entry of log) {
    await client.query(
      `INSERT INTO activity_log ("createdAt", type, "actorId", "userId", "eventId", "teamId", "shiftId", details)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        entry.at,
        entry.type,
        entry.actorId,
        entry.userId ?? null,
        entry.eventId ?? null,
        entry.teamId ?? null,
        entry.shiftId ?? null,
        JSON.stringify(entry.details)
      ]
    );
  }

  await client.query('COMMIT');

  const signups = [...signupsByUser.values()].reduce((sum, list) => sum + list.length, 0);
  console.log(
    `Seeded 2 events, ${teams.length} teams, ${shifts.length} shifts, ${signups} signups,`
  );
  console.log(`${volunteers.length + leads.length + 2} users and ${log.length} log entries.`);
  console.log(`\nSign in with password "${PASSWORD}" as:`);
  console.log(`  ${admin.email.padEnd(28)} admin`);
  console.log(`  ${organiser.email.padEnd(28)} organiser of Seed Fest`);
  for (const [index, lead] of leads.entries()) {
    console.log(`  ${lead.email.padEnd(28)} team lead, ${teams[index].spec.name}`);
  }
  console.log(`  ${volunteers[0].email.padEnd(28)} volunteer (and ${volunteers.length - 1} more)`);
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  throw error;
} finally {
  await client.end();
}
