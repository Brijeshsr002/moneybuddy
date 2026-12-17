// Fill these in after creating your Google Cloud project (see README).
// These are PUBLIC identifiers, not secrets. Never put a client secret,
// VAPID private key or any password in this file.
window.MB_CONFIG = {
  googleClientId: 'PASTE_OAUTH_CLIENT_ID.apps.googleusercontent.com',
  googleApiKey: 'PASTE_BROWSER_API_KEY',        // restricted to Google Picker API + your site
  googleProjectNumber: 'PASTE_PROJECT_NUMBER',   // numeric, from Google Cloud project settings
  pushApiBase: '/.netlify/functions',            // set to '' if you host without the push functions
  pollSeconds: 30,                               // how often to check for changes while open
};