/**
 * Application global type definitions
 * Put all your type definitions here so we can access them everywhere
 * @author Michael Townsend <@continuities>
 * @since 2025-11-10
 */

import type { AppRoutes } from '../../../../.next/types/routes';

declare global {
  type FormSubmitAction = (data: FormData) => Promise<void>;
  type PagePropsWithSearch<T extends AppRoutes, S> = Omit<PageProps<T>, 'searchParams'> & {
    searchParams: Promise<S>;
  };
  type WithRequired<T, K extends keyof T> = T & Required<Pick<T, K>>;
  type PartialBy<T, K extends keyof T> = Omit<T, K> & Partial<Pick<T, K>>;
  type PartialWithRequired<T, R extends keyof T> = Partial<T> & Pick<T, R>;
  type OptionalKeys<T> = {
    [K in keyof T]-?: undefined extends T[K] ? K : never;
  }[keyof T];
  /** Email templates the mailer can have built at send time, with the IDs each one needs */
  type DeferredTemplateParamsMap = {
    ShiftEmail: { eventId: EventId; userId: UserId };
  };
  type DeferredTemplate = keyof DeferredTemplateParamsMap;
  type DeferredTemplateParams = DeferredTemplateParamsMap[DeferredTemplate];

  /** Things recorded in the activity log ("email.dropped" is written by the mailer) */
  type ActivityType =
    | 'shift.volunteer_added'
    | 'shift.volunteer_removed'
    | 'shift.created'
    | 'shift.updated'
    | 'shift.deleted'
    | 'role.added'
    | 'role.removed'
    | 'event.created'
    | 'event.updated'
    | 'event.deleted'
    | 'event.archived'
    | 'event.unarchived'
    | 'team.created'
    | 'team.updated'
    | 'team.deleted'
    | 'qualification.created'
    | 'qualification.updated'
    | 'qualification.deleted'
    | 'qualification.granted'
    | 'qualification.revoked'
    | 'email.dropped';
  /** Emails from the email queue, shown alongside the activity log */
  type EmailLogType = 'email.sent' | 'email.failed' | 'email.pending';
  type LogEntryType = ActivityType | EmailLogType;
  type ActivityCategory =
    | 'signup'
    | 'shift'
    | 'role'
    | 'event'
    | 'team'
    | 'qualification'
    | 'email';

  interface LogFilters {
    category?: ActivityCategory;
    eventId?: EventId;
    searchQuery?: string;
    /** YYYY-MM-DD, inclusive */
    from?: string;
    /** YYYY-MM-DD, inclusive */
    to?: string;
  }

  interface LogEntry {
    id: string;
    at: Date;
    type: LogEntryType;
    actorId?: UserId;
    actorName?: string;
    userId?: UserId;
    userName?: string;
    eventId?: EventId;
    eventName?: string;
    details: { shiftTitle?: string; teamName?: string; role?: UserRole; [key: string]: unknown };
    email?: { to?: string; subject?: string; template?: string; retries: number };
  }

  type SendEmailResult =
    | {
        status: 'sent';
      }
    | {
        status: 'queued';
      }
    | {
        status: 'failed';
        error: string;
      };

  interface EmailCustomisation {
    subject: string;
    body: string;
    includeShifts: boolean;
  }

  type UserId = string;
  type AccountId = string;
  type EventId = string;
  type TeamId = string;
  type ShiftId = string;
  type RequirementId = string;
  type QualificationId = string;
  type UrlSlug = string;
  type TimeString = string; // ISO 8601 time string, e.g. "14:30"
  type EventDay = number; // 0 for first day, 1 for second day, etc.
  type LocaleKey = string;
  type MultilingualString = Record<LocaleKey, string>;

  type EventDayTime = {
    day: EventDay;
    time: TimeString;
  };

  /* Objects of this type contain PII and should NEVER be sent to the client, with the exception of currentUser
   * Convert to a VolunteerInfo object using @/lib/volunteer.ts */
  interface User {
    id: UserId;
    name: string;
    chosenName: string;
    email: string;
    roles: UserRole[];
    deletedAt?: Date;
  }
  type UserCreationModel = Omit<User, 'id' | 'roles' | 'chosenName'> &
    Partial<Pick<User, 'chosenName'>>;
  type UserUpdateModel = Omit<User, 'roles' | 'chosenName'> & Partial<Pick<User, 'chosenName'>>;

  /* These align with the role_type enum in the database
   * If you change this, you must also change the role_type enum in psql */
  type UserRoleType = 'admin' | 'organiser' | 'team-lead';
  type AdminRole = { type: 'admin' }; // Global platform-wide control
  type OrganiserRole = { type: 'organiser'; eventId: EventId }; //Full control over all event specific data, users, and settings
  type TeamLeadRole = { type: 'team-lead'; eventId: EventId; teamId: TeamId }; // Manage volunteers in assigned area
  type UserRole = AdminRole | OrganiserRole | TeamLeadRole;

  type PermissionsProfile = {
    userId: UserId;
  } & {
    [K in UserRoleType]: boolean;
  };

  type UserRoleMatchCriteria = PartialWithRequired<UserRole, 'type'>;

  interface EventInfo {
    id: EventId;
    name: string;
    slug: UrlSlug;
    startDate: Date;
    endDate: Date;
    timeFormat?: '12h' | '24h';
    requiredVolunteerHours?: number;
    archived?: boolean;
    logo?: string;
    logoDark?: string;
    favicon?: string;
  }

  interface TeamInfo {
    id: TeamId;
    name: string;
    eventId: EventId;
    slug: UrlSlug;
    description: string;
    contactAddress: string;
  }

  interface ShiftInfo {
    id: ShiftId;
    teamId: TeamId;
    isActive: boolean;
    title: string;
    description?: string;
    eventDay: EventDay;
    startTime: TimeString;
    durationHours: number;
    volunteerHours?: number;
    minVolunteers: number;
    maxVolunteers: number;
    requirements: QualificationId[];
  }

  type ThemeMode = 'light' | 'dark' | 'system';

  interface CookieConfig {
    name: string;
    maxAge?: number; // in seconds
  }

  interface QualificationInfo {
    id: QualificationId;
    name: string;
    eventId: EventId;
    teamId?: TeamId;
    errorMessage: string;
  }

  interface ShiftRequirement {
    shiftId: ShiftId;
    qualificationId: QualificationId;
  }

  interface VolunteerInfo {
    id: UserId;
    displayName: string;

    /* Only included if the requesting user has permission to see it */
    roles?: UserRole[];
    email?: string;
    fullName?: string;
  }

  interface NamedOption<T> {
    id: T;
    name: string | MultilingualString;
  }

  // Ticketing integration
  type TicketProvider = 'pretix';
  type TicketOrganiser = string;
  type TicketEvent = string;
  type TicketId = number;
  type TicketString = string;
  type TicketOrderCode = string;
  type TicketSyncHistoryStatus = 'success' | 'timeout' | 'refused';
  interface Ticket {
    provider: TicketProvider;
    organiser: TicketOrganiser;
    event: TicketEvent;
    id: TicketId;
  }
  interface OrderedTicket extends Ticket {
    orderRef: string;
  }
  interface TicketingEventContext {
    name: MultilingualString;
    items: Record<TicketId, MultilingualString>;
  }
  interface TicketingOrganiserContext {
    name: string;
    events: Record<TicketEvent, TicketingEventContext>;
  }
  interface TicketingContext {
    provider: TicketProvider;
    organisers: Record<TicketOrganiser, TicketingOrganiserContext>;
  }

  // Filters
  interface UserFilters {
    roleType?: UserRoleType;
    searchQuery?: string;
    showDeleted?: boolean;
    withQualification?: QualificationId;
    withoutQualification?: QualificationId;
    onTeam?: TeamId;
    eventHours?: number;
    /* Only volunteers with at least one shift in this event. Also the event used for hours filters. */
    eventId?: EventId;
    /* Only volunteers with fewer hours than the event's requiredVolunteerHours */
    belowMinimumHours?: boolean;
    /* Only volunteers whose imported Pretix ticket for the event has been cancelled */
    cancelledTicket?: boolean;
  }

  interface TeamFilters {
    searchQuery?: string;
  }

  interface ShiftFilters {
    searchQuery?: string;
    teamId?: TeamId;
  }

  interface EventFilters {
    searchQuery?: string;
    showArchived?: boolean;
  }
}
