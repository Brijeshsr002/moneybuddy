import { route } from '../lib/glue.mjs';

const subscribe = route('subscribe', ['POST']);
const unsubscribe = route('unsubscribe', ['DELETE']);
export default async (req) => (req.method === 'DELETE' ? unsubscribe(req) : subscribe(req));