import { Profile } from '../domain/types';

/**
 * Determines whether the remote Supabase account already contains user data.
 * When true, an unmigrated/secondary device logging in must treat the cloud
 * as the source of truth and MUST NOT blindly upload legacy local records
 * with different IDs (which would duplicate cards, purchases, invoices, etc.).
 */
export function hasRemoteCloudData(params: {
  remoteProfile: Partial<Profile> | null;
  remoteEntities: Record<string, unknown[]>;
}): boolean {
  const { remoteProfile, remoteEntities } = params;

  if (remoteProfile?.onboarding_completed) return true;
  if ((remoteProfile?.initial_balance_cents ?? 0) > 0) return true;

  for (const [entityName, rows] of Object.entries(remoteEntities)) {
    if (entityName === 'categories') continue;
    if (Array.isArray(rows) && rows.length > 0) {
      return true;
    }
  }

  return false;
}
