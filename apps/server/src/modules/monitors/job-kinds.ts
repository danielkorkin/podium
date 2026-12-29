/** EVERY JOB KIND OF THE MONITORS, for `modules/jobs/server-kinds.ts`. A family with a job adds it here. */

// The notices, one message per subscriber (POD-155).
import './delivery-job'
// Timers and alerts about stuck work, one clock per monitor (POD-158).
import './sources/time'
// Plans near their limit, and machines offline or low (POD-160).
import './sources/limits-job'
// Moved branches and freed locks (POD-159).
import './git-jobs'
// The runs of command monitors (POD-161).
import './command-job'
