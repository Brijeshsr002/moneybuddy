// Shared data API (Netlify Blobs). Every call needs the family passcode.
//   GET  /.netlify/functions/data?meta=1        -> { version }
//   GET  /.netlify/functions/data               -> { data, version }
//   GET  /.netlify/functions/data?backups=1     -> { backups: [day...] }
//   GET  /.netlify/functions/data?backup=DAY    -> { data }
//   PUT  /.netlify/functions/data  {data, expectedVersion} -> { version }
//   POST /.netlify/functions/data  {data}       -> { version }  (first time only)
import { cloudCore, callerOf, json } from '../lib/glue.mjs';
import { HttpError } from '../lib/cloudcore.mjs';

export default async (req) => {
  try {
    const core = cloudCore();
    await core.checkKey(req.headers.get('authorization'), callerOf(req));
    const q = new URL(req.url).searchParams;
    if (req.method === 'GET') {
      if (q.get('meta')) return json(200, await core.meta());
      if (q.get('backups')) return json(200, await core.backups());
      if (q.get('backup')) return json(200, await core.readBackup({ day: q.get('backup') }));
      return json(200, await core.read());
    }
    let body;
    try { body = await req.json(); } catch { return json(400, { error: 'Invalid JSON.' }); }
    if (req.method === 'PUT') return json(200, await core.write(body));
    if (req.method === 'POST') return json(200, await core.create(body));
    return json(405, { error: 'Method not allowed.' });
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.message });
    console.error('[data] unexpected error', err && err.name);
    return json(500, { error: 'Database error. Try again.' });
  }
};
