import { runNightly } from '../lib/glue.mjs';

// Every day at 9:00 pm India time (15:30 UTC): remind both people to add
// the day's expenses. Change the time here if you like (cron, in UTC).
export default async () => {
  await runNightly();
};

export const config = { schedule: '30 15 * * *' };