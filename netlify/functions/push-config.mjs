import { pushEnabled, emailEnabled, cloudEnabled, json } from '../lib/glue.mjs';

// Public: tells the app what the server can do, and the VAPID public key.
export default async () => json(200, {
  enabled: pushEnabled(),
  cloud: cloudEnabled(),
  email: pushEnabled() && emailEnabled(),
  vapidPublicKey: pushEnabled() ? process.env.VAPID_PUBLIC_KEY.trim() : null,
});