import { route } from '../lib/glue.mjs';

// Records that a person closed a day (after it is saved in the shared file).
export default route('closeDay', ['POST']);
