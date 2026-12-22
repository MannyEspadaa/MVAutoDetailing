import { assertAccess, type Area } from "./policy";
import type { SessionUser } from "./session";

/**
 * Wraps a server action so it checks the caller's access on the server before doing anything
 * (NFR-7). Every admin, staff and customer action must be built with this; PT-01 checks that
 * action files outside the public allow-list export nothing else.
 */
export function withAccess<A extends unknown[], R>(
  getUser: () => Promise<SessionUser | null>,
  area: Area,
  fn: (user: SessionUser, ...args: A) => Promise<R>,
): (...args: A) => Promise<R> {
  return async (...args: A) => {
    const user = await getUser();
    assertAccess(user, area);
    return fn(user, ...args);
  };
}
