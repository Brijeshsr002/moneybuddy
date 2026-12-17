import { route } from '../lib/glue.mjs';

// Refreshes the server's copy of reminder settings after they change in the app.
export default route('syncSettings', ['POST']);