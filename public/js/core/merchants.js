// Common apps and shops in India, each with the category it usually belongs to.
// Picking one on the expense form fills the note and the category.
export const MERCHANTS = [
  { name: 'Blinkit', category: 'Groceries', color: '#F8CB46', ink: '#1F2937' },
  { name: 'Zepto', category: 'Groceries', color: '#5B2D90' },
  { name: 'Swiggy Instamart', short: 'Instamart', category: 'Groceries', color: '#FC8019' },
  { name: 'BigBasket', category: 'Groceries', color: '#84C225' },
  { name: 'JioMart', category: 'Groceries', color: '#0078AD' },
  { name: 'Swiggy', category: 'Food & dining', color: '#FC8019' },
  { name: 'Zomato', category: 'Food & dining', color: '#E23744' },
  { name: 'Amazon', category: 'Shopping', color: '#232F3E' },
  { name: 'Flipkart', category: 'Shopping', color: '#2874F0' },
  { name: 'Myntra', category: 'Shopping', color: '#FF3F6C' },
  { name: 'Meesho', category: 'Shopping', color: '#9F2089' },
  { name: 'Ajio', category: 'Shopping', color: '#2C4152' },
  { name: 'Nykaa', category: 'Shopping', color: '#FC2779' },
  { name: 'Uber', category: 'Transport', color: '#111827' },
  { name: 'Ola', category: 'Transport', color: '#1C1C1C' },
  { name: 'Rapido', category: 'Transport', color: '#F9C933', ink: '#1F2937' },
  { name: 'IRCTC', category: 'Travel', color: '#1A3D7C' },
  { name: 'MakeMyTrip', category: 'Travel', color: '#E7352C' },
  { name: 'BookMyShow', category: 'Entertainment', color: '#F84464' },
  { name: 'Netflix', category: 'Entertainment', color: '#E50914' },
  { name: 'Hotstar', category: 'Entertainment', color: '#0F1E5C' },
  { name: 'Spotify', category: 'Entertainment', color: '#1DB954' },
  { name: 'PharmEasy', category: 'Health', color: '#10847E' },
  { name: 'Apollo Pharmacy', short: 'Apollo', category: 'Health', color: '#0B7A8F' },
  { name: 'Tata 1mg', short: '1mg', category: 'Health', color: '#FF6F61' },
  { name: 'Mobile recharge', short: 'Recharge', category: 'Bills & utilities', color: '#64748B' },
  { name: 'Electricity bill', short: 'Electricity', category: 'Bills & utilities', color: '#F59E0B' },
  { name: 'Petrol pump', short: 'Petrol pump', category: 'Petrol', color: '#16A34A' },
];

// The app or shop a note names, if any (longest name first, so "Swiggy Instamart" beats "Swiggy").
const BY_LENGTH = [...MERCHANTS].sort((a, b) => b.name.length - a.name.length);
export function merchantOf(note) {
  const s = String(note || '').toLowerCase();
  if (!s) return null;
  return BY_LENGTH.find((m) => s.includes(m.name.toLowerCase())) || null;
}

// Spending per app or shop. Entries that name none are left out.
export function byMerchant(txs) {
  const m = new Map();
  for (const t of txs) {
    if (t.deleted || t.kind !== 'expense') continue;
    const hit = merchantOf(t.note);
    if (!hit) continue;
    const cur = m.get(hit.name) || { merchant: hit, amount: 0, count: 0 };
    cur.amount += t.amount; cur.count += 1;
    m.set(hit.name, cur);
  }
  return [...m.values()].sort((a, b) => b.amount - a.amount);
}
