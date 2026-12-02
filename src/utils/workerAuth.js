import { auth } from '../firebase';

/**
 * Retrieve Firebase ID Token Authorization header for authenticated Worker API requests.
 */
export async function getStaffAuthHeaders() {
  try {
    const token = await auth.currentUser?.getIdToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}
