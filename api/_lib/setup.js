// SHA-256 of the one-time link that creates the landlord account (or, once used, a new
// link made with `npm run setup-link` resets the landlord's username and password).
// Only the hash is stored here; the link itself cannot be worked out from it.
export const SETUP_HASH = process.env.SETUP_HASH || '40eafe585ceb27a21330034528a04d3a027fcb546d4890ce52da412ff7750342';
