// The one Vercel function. vercel.json sends every /api/<name> call here.
import { handle } from '../server/router.mjs';

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
