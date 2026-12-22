import "server-only";
import { forbidden, unauthorized } from "next/navigation";
import { withAccess } from "@/lib/auth/with-access";
import { AccessError, type Area } from "@/lib/auth/policy";
import type { SessionUser } from "@/lib/auth/session";
import { currentUser } from "./web";

/**
 * Use in "use server" files: export const doThing = protectedAction("area", async (user, ...) => …).
 * A refused call ends with HTTP 401 (no session) or 403 (wrong role) before the action body runs.
 */
export function protectedAction<A extends unknown[], R>(area: Area, fn: (user: SessionUser, ...args: A) => Promise<R>) {
  const guarded = withAccess(currentUser, area, fn);
  return async (...args: A): Promise<R> => {
    try {
      return await guarded(...args);
    } catch (e) {
      if (e instanceof AccessError) {
        if (e.kind === "unauthenticated") unauthorized();
        forbidden();
      }
      throw e;
    }
  };
}
