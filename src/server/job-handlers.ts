import { registerJob } from "@/lib/jobs";
import { runReminder, purgeOldHolds } from "@/server/booking/service";
import { runReviewRequest } from "@/server/booking/jobwork";

/**
 * Every background job kind, registered in one place. Imported by the worker (instrumentation.ts)
 * and by the test hook that runs due jobs, so both run the same handlers.
 */
registerJob("booking_reminder", runReminder);
registerJob("review_request", runReviewRequest); // Phase 7, UC-17 step 6
// Holds and stand-in payment pages are purged on every worker tick (instrumentation.ts), not as a job.
export { purgeOldHolds };

export const JOB_KINDS = ["booking_reminder", "review_request"] as const;
