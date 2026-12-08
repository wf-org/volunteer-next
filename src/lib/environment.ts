/**
 * Functions that check environment variables
 * @since 2026-11-28
 * @author Michael Townsend <@continuities>
 */

/**
 * Checks whether ticketing integration is enabled
 * Currently only supports pretix
 * @returns Whether ticketing is enabled
 */
export const isTicketingEnabled = () => {
  // For now, 'pretix' is the only implemented provider
  // It needs Pretix to also be the OAuth provider, or we can't link accounts
  // to tickets
  return process.env.TICKETING_PROVIDER === 'pretix' && Boolean(process.env.OAUTH_PROVIDER_ID);
};

/**
 * Cleans an environment variable's value: drops an inline `# comment` and surrounding whitespace
 * @param value The raw value
 * @returns The cleaned value, or undefined if nothing is left
 */
export const cleanEnvValue = (value: string | undefined): string | undefined => {
  const cleaned = value?.split(/\s+#/)[0].trim();
  return cleaned ? cleaned : undefined;
};

/**
 * Reads a true/false environment variable
 * @param value The raw value
 * @param defaultValue Returned when the value is unset or empty
 * @returns true only for "true" (in any case), otherwise false
 */
export const envFlag = (value: string | undefined, defaultValue: boolean): boolean => {
  const cleaned = cleanEnvValue(value);
  return cleaned === undefined ? defaultValue : cleaned.toLowerCase() === 'true';
};
