/**
 * EVERY TIME VALUE OF APPLE PUSH (POD-177), in one place. Apple publishes no number for its Live
 * Activity budget, so the send intervals are ours; the 8 hours are Apple's.
 */

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

/** A burst of session and task changes becomes one look at the summary. */
export const ACTIVITY_SETTLE_MS = 2 * SECOND
/** Something starts or stops needing the person (priority 10): at most this often. */
export const ACTIVITY_ATTENTION_GAP_MS = 10 * SECOND
/** Counts and progress (priority 5, outside Apple's budget): at most this often. */
export const ACTIVITY_ROUTINE_GAP_MS = 60 * SECOND
/** The card greys out when no update came for this long. */
export const ACTIVITY_STALE_MS = 20 * MINUTE
/** While something works or waits, an unchanged card is sent again after this long. */
export const ACTIVITY_RENEW_MS = 10 * MINUTE
/** Nothing works and nothing waits for this long: the activity, and the burst of work, end. */
export const ACTIVITY_QUIET_MS = 10 * MINUTE
/** Apple ends a Live Activity after about this long. */
export const ACTIVITY_MAX_MS = 8 * HOUR
/** Apple holds a remote start for a phone that is off for at most this long. */
export const ACTIVITY_START_EXPIRY_MS = 10 * MINUTE

/** An alert nobody received within this time is no longer worth showing. */
export const ALERT_EXPIRY_MS = HOUR

/** An alert Apple did not take for a passing reason: the first new try, then the pause after each
 *  failed one, which doubles; and how many tries in all after the first send. */
export const ALERT_RETRY_FIRST_MS = 10 * SECOND
export const ALERT_RETRY_PAUSE_MS = 30 * SECOND
export const ALERT_RETRIES = 3

/** Apple asks for a new signed token between every 20 and every 60 minutes. */
export const PROVIDER_TOKEN_MS = 50 * MINUTE
export const APNS_REQUEST_TIMEOUT_MS = 15 * SECOND
export const APNS_CONNECT_TIMEOUT_MS = 10 * SECOND
/** An unused connection to Apple closes after this long. */
export const APNS_IDLE_MS = 5 * MINUTE

/** Apple's own advice after a server error of theirs. */
export const HOLD_AFTER_SERVER_ERROR_MS = 15 * MINUTE
/** After "too many requests", or when Apple could not be reached. */
export const HOLD_AFTER_BUSY_MS = MINUTE
/** After a refusal that stays until someone changes the key or the app. */
export const HOLD_AFTER_REFUSAL_MS = 15 * MINUTE
