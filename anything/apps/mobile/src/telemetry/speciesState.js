// The ACTIVE pet's species key (0177, "any-pet"), stamped on screen_view / feature_used / funnel_step so analytics can be
// split by pet type. Memory only; set by useSpecies' telemetry sync (hooks/useSpecies.js). PURE.
// Only a registry SPECIES value is kept; anything else clears it (the event then carries no species).

import { SPECIES } from './registry';

let current = null;

export function setCurrentSpecies(species) {
  current = SPECIES.includes(species) ? species : null;
}

export function getCurrentSpecies() {
  return current;
}

// Events that carry the optional `species` prop (registry PROP_SCHEMA).
export const SPECIES_EVENTS = new Set(['screen_view', 'feature_used', 'funnel_step']);

/** props + { species } for a species-tagged event when an active species is known; otherwise props unchanged. */
export function withSpecies(name, props) {
  if (!current || !SPECIES_EVENTS.has(name)) return props;
  if (props && props.species !== undefined) return props;
  return { ...(props || {}), species: current };
}
