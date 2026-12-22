import type { DB } from "@/db";
import { users } from "@/db/schema";
import { now } from "@/lib/clock";
import { hashPassword, passwordProblem } from "@/lib/auth/password";
import { emailSchema } from "./accounts";
import type { Role } from "@/lib/auth/policy";

/** Creates a verified account directly. Used by the create-admin script and test hooks only. */
export async function createVerifiedUser(
  db: DB,
  input: { email: string; password: string; role: Role; name?: string },
): Promise<string> {
  const email = emailSchema.parse(input.email);
  const problem = passwordProblem(input.password);
  if (problem) throw new Error(problem);
  const t = now();
  const [row] = await db
    .insert(users)
    .values({ email, name: input.name ?? null, role: input.role, passwordHash: await hashPassword(input.password), createdAt: t, emailVerifiedAt: t })
    .returning({ id: users.id });
  return row.id;
}
