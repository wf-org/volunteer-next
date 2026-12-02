import { getUser } from '@/service/user-service';
import { canAccess } from '@/utils/permissions';

/**
 * Shortens a name to the first word plus the last word's initial ("Jane Q. Smith" -> "Jane S."),
 * matching how the database derives a default chosen name. Single-word names are unchanged.
 * @param name The name to shorten
 * @returns The shortened name
 */
export const abbreviateName = (name: string): string => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) {
    return parts[0] ?? '';
  }
  const lastInitial = Array.from(parts[parts.length - 1])[0];
  return `${parts[0]} ${lastInitial.toUpperCase()}.`;
};

const stripPII = (user: User, profile: PermissionsProfile): VolunteerInfo => {
  const isSelf = user.id === profile.userId;
  const canAccessFullName = isSelf || canAccess('VolunteerInfo', 'fullName', profile);
  const canAccessEmail = isSelf || canAccess('VolunteerInfo', 'email', profile);

  // Chosen names can hold a full name (e.g. from the Pretix import), so only people who may
  // see full names get it unshortened
  const volunteer: VolunteerInfo = {
    id: user.id,
    displayName: canAccessFullName ? user.chosenName : abbreviateName(user.chosenName ?? '')
  };

  if (canAccessFullName) {
    volunteer.fullName = user.name;
    if (!user.chosenName) {
      volunteer.displayName = user.name;
    }
  }

  if (canAccessEmail) {
    volunteer.email = user.email;
  }

  if (isSelf || canAccess('VolunteerInfo', 'roles', profile)) {
    volunteer.roles = user.roles;
  }

  return volunteer;
};

/**
 * Creates a VolunteerInfo object from a User object, stripping fields based on the permissions of the requesting user.
 * @param user The user object from which to create the VolunteerInfo
 * @param permissionsProfile The PermissionsProfile of the currently authenticated user
 * @returns A VolunteerInfo object containing the fields that the requesting user has permission to see.
 */
export function userToVolunteer(user: User, permissionsProfile: PermissionsProfile): VolunteerInfo {
  return stripPII(user, permissionsProfile);
}

/**
 * Converts an array of User objects to an array of VolunteerInfo objects, stripping fields based on the permissions of the requesting user.
 * @param users An array of User objects to convert to VolunteerInfo objects
 * @param permissionsProfile The PermissionsProfile of the currently authenticated user
 * @returns An array of VolunteerInfo objects
 */
export function usersToVolunteers(
  users: User[],
  permissionsProfile: PermissionsProfile
): VolunteerInfo[] {
  return users.map((user) => stripPII(user, permissionsProfile));
}

/**
 * Wrapper for getUser that handles nulls and VolunteerInfo conversion
 * @param userId The ID of the user for which to retrieve volunteer information
 * @param permissionsProfile The PermissionsProfile of the currently authenticated user
 * @returns A VolunteerInfo object for the specified user, or null if the user does not exist or no userId is provided
 */
export async function getVolunteerById(
  userId: UserId | null,
  eventId: EventId | null,
  permissionsProfile: PermissionsProfile
): Promise<VolunteerInfo | null> {
  if (!userId) {
    return null;
  }
  const user = await getUser(userId, eventId ?? undefined);
  return user ? stripPII(user, permissionsProfile) : null;
}
