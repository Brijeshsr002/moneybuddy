import { runMorning } from '../lib/glue.mjs';

// Every day at 9:00 am India time (03:30 UTC): if someone did not tap
// "Done for today" yesterday, tell the other person. Cron is in UTC.
export default async () => {
  await runMorning();
};

export const config = { schedule: '30 3 * * *' };
