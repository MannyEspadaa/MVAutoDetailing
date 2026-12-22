// Usage: npm run create-admin -- owner@example.com "a-long-password" "Owner Name"
import { getDb } from "../src/db";
import { createVerifiedUser } from "../src/server/users-admin";

const [email, password, name] = process.argv.slice(2);
if (!email || !password) {
  console.error('Usage: npm run create-admin -- <email> <password> ["Name"]');
  process.exit(1);
}
const db = await getDb();
const id = await createVerifiedUser(db, { email, password, role: "admin", name });
console.log(`Admin account created: ${email} (${id})`);
process.exit(0);
