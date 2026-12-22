import { beforeEach } from "vitest";
import { resetDbForTests } from "@/db";
import { setClockOffsetMs } from "@/lib/clock";

process.env.JOB_WORKER = "0";
process.env.APP_URL = "http://localhost:3000";

beforeEach(async () => {
  setClockOffsetMs(0);
  await resetDbForTests();
});
