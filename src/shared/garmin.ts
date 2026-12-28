/** Where a ride stands on its way to Garmin Connect. */
export type GarminRide =
  | { state: 'waiting'; message?: string }
  | { state: 'sending' }
  | { state: 'sent' }
  /** Garmin turned the ride down, so trying again by itself is pointless. */
  | { state: 'refused'; message: string };

export interface GarminStatus {
  /** False where the app must not reach Garmin, as in automated checks. */
  available: boolean;
  signedIn: boolean;
  /** Send every ride by itself once it is saved. */
  auto: boolean;
  rides: Record<string, GarminRide>;
}

export type UploadResult =
  | { kind: 'sent' }
  | { kind: 'signIn' }
  | { kind: 'later'; message: string }
  | { kind: 'refused'; message: string };

const DUPLICATE = 202;

/**
 * Reads Garmin's answer to an upload. The format is not published. It is known from open-source
 * tools: `detailedImportResult` lists what worked and what failed, and a ride that is already there
 * comes back as status 409 or as a failure with code 202.
 */
export function readAnswer(status: number, body: string): UploadResult {
  if (status === 401) return { kind: 'signIn' };
  let failures: { messages?: { code?: number; content?: string }[] | null }[] = [];
  let understood = false;
  try {
    const result = JSON.parse(body)?.detailedImportResult;
    understood = !!result && typeof result === 'object';
    if (Array.isArray(result?.failures)) failures = result.failures;
  } catch { /* not JSON */ }
  const messages = failures.flatMap((f) => f?.messages ?? []);
  if (status === 409 || messages.some((m) => m.code === DUPLICATE)) return { kind: 'sent' };
  if (failures.length) return { kind: 'refused',
    message: `Garmin did not accept this ride${messages[0]?.content ? `: ${messages[0].content}` : '.'}` };
  // A web page instead of a result means the ride did not arrive, whatever the status says.
  if (status >= 200 && status < 300 && understood) return { kind: 'sent' };
  if (status === 412) return { kind: 'later',
    message: 'Garmin needs your permission to store uploads. Open connect.garmin.com, accept it there, then try again.' };
  if (status === 403 || status === 429) return { kind: 'later',
    message: 'Garmin is refusing uploads from the app right now. Try again later.' };
  if (status >= 500) return { kind: 'later', message: 'Garmin Connect is having trouble. Try again later.' };
  return { kind: 'later', message: `Garmin gave an answer the app does not know (${status}). Its website may have changed.` };
}
