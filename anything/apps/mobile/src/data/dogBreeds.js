// Canonical dog-breed list for the searchable BreedPicker.
//
// WHY: free-text breed entry produces inconsistent data ("Golden Retriever" /
// "Golden" / misspellings) that later breaks breed filtering and matching. This
// bundled constant constrains input to a known, consistently-spelled list while
// the picker still allows "Mixed Breed" and a deliberate type-your-own fallback.
//
// The names are the CANONICAL ENGLISH strings we persist to the pet row (breed
// comparisons rely on them) — the STORED value is never translated. For display,
// breedLabel(t, breed) resolves a Spanish name from `trainingUi.breeds.<english name>`
// when one is established (Pastor Alemán, Caniche, Bulldog Francés…) and otherwise
// shows the international name as-is. Search matches both the English and the
// displayed name. "Mixed Breed" is handled as a pinned option in the picker and is
// intentionally NOT in this array.
//
// Sorted alphabetically (see the dogBreeds.test sort guard).

import { CAT_BREEDS, COMMON_CAT_BREEDS } from "./catBreeds";

export const DOG_BREEDS = [
  "Affenpinscher",
  "Afghan Hound",
  "Airedale Terrier",
  "Akita",
  "Alaskan Klee Kai",
  "Alaskan Malamute",
  "American Bulldog",
  "American Cocker Spaniel",
  "American Eskimo Dog",
  "American Foxhound",
  "American Hairless Terrier",
  "American Pit Bull Terrier",
  "American Staffordshire Terrier",
  "American Water Spaniel",
  "Anatolian Shepherd Dog",
  "Australian Cattle Dog",
  "Australian Kelpie",
  "Australian Shepherd",
  "Australian Terrier",
  "Basenji",
  "Basset Hound",
  "Beagle",
  "Bearded Collie",
  "Beauceron",
  "Bedlington Terrier",
  "Belgian Malinois",
  "Belgian Sheepdog",
  "Belgian Tervuren",
  "Bernedoodle",
  "Bernese Mountain Dog",
  "Bichon Frise",
  "Black and Tan Coonhound",
  "Black Russian Terrier",
  "Bloodhound",
  "Bluetick Coonhound",
  "Boerboel",
  "Border Collie",
  "Border Terrier",
  "Borzoi",
  "Boston Terrier",
  "Bouvier des Flandres",
  "Boxer",
  "Boykin Spaniel",
  "Bracco Italiano",
  "Briard",
  "Brittany",
  "Brussels Griffon",
  "Bull Terrier",
  "Bulldog",
  "Bullmastiff",
  "Cairn Terrier",
  "Cane Corso",
  "Cardigan Welsh Corgi",
  "Catahoula Leopard Dog",
  "Cavalier King Charles Spaniel",
  "Cavapoo",
  "Chesapeake Bay Retriever",
  "Chihuahua",
  "Chinese Crested",
  "Chinese Shar-Pei",
  "Chow Chow",
  "Clumber Spaniel",
  "Cockapoo",
  "Cocker Spaniel",
  "Collie",
  "Coton de Tulear",
  "Curly-Coated Retriever",
  "Dachshund",
  "Dalmatian",
  "Dandie Dinmont Terrier",
  "Doberman Pinscher",
  "Dogue de Bordeaux",
  "English Cocker Spaniel",
  "English Foxhound",
  "English Setter",
  "English Springer Spaniel",
  "English Toy Spaniel",
  "Entlebucher Mountain Dog",
  "Field Spaniel",
  "Finnish Lapphund",
  "Finnish Spitz",
  "Flat-Coated Retriever",
  "Fox Terrier",
  "French Bulldog",
  "German Pinscher",
  "German Shepherd Dog",
  "German Shorthaired Pointer",
  "German Wirehaired Pointer",
  "Giant Schnauzer",
  "Glen of Imaal Terrier",
  "Golden Doodle",
  "Golden Retriever",
  "Gordon Setter",
  "Great Dane",
  "Great Pyrenees",
  "Greater Swiss Mountain Dog",
  "Greyhound",
  "Havanese",
  "Ibizan Hound",
  "Icelandic Sheepdog",
  "Irish Setter",
  "Irish Terrier",
  "Irish Water Spaniel",
  "Irish Wolfhound",
  "Italian Greyhound",
  "Jack Russell Terrier",
  "Japanese Chin",
  "Japanese Spitz",
  "Keeshond",
  "Kerry Blue Terrier",
  "Komondor",
  "Kuvasz",
  "Labradoodle",
  "Labrador Retriever",
  "Lagotto Romagnolo",
  "Lakeland Terrier",
  "Leonberger",
  "Lhasa Apso",
  "Lowchen",
  "Maltese",
  "Maltipoo",
  "Manchester Terrier",
  "Mastiff",
  "Miniature American Shepherd",
  "Miniature Bull Terrier",
  "Miniature Pinscher",
  "Miniature Schnauzer",
  "Neapolitan Mastiff",
  "Newfoundland",
  "Norfolk Terrier",
  "Norwegian Elkhound",
  "Norwegian Lundehund",
  "Norwich Terrier",
  "Nova Scotia Duck Tolling Retriever",
  "Old English Sheepdog",
  "Papillon",
  "Pekingese",
  "Pembroke Welsh Corgi",
  "Petit Basset Griffon Vendeen",
  "Pharaoh Hound",
  "Plott Hound",
  "Pointer",
  "Polish Lowland Sheepdog",
  "Pomeranian",
  "Poodle",
  "Poodle (Miniature)",
  "Poodle (Standard)",
  "Poodle (Toy)",
  "Portuguese Water Dog",
  "Pug",
  "Puggle",
  "Puli",
  "Pumi",
  "Rat Terrier",
  "Redbone Coonhound",
  "Rhodesian Ridgeback",
  "Rottweiler",
  "Russell Terrier",
  "Saint Bernard",
  "Saluki",
  "Samoyed",
  "Schipperke",
  "Scottish Deerhound",
  "Scottish Terrier",
  "Sealyham Terrier",
  "Shetland Sheepdog",
  "Shiba Inu",
  "Shih Tzu",
  "Shihpoo",
  "Siberian Husky",
  "Silky Terrier",
  "Skye Terrier",
  "Sloughi",
  "Small Munsterlander Pointer",
  "Soft Coated Wheaten Terrier",
  "Spanish Water Dog",
  "Spinone Italiano",
  "Staffordshire Bull Terrier",
  "Standard Schnauzer",
  "Sussex Spaniel",
  "Swedish Vallhund",
  "Tibetan Mastiff",
  "Tibetan Spaniel",
  "Tibetan Terrier",
  "Toy Fox Terrier",
  "Treeing Walker Coonhound",
  "Vizsla",
  "Weimaraner",
  "Welsh Springer Spaniel",
  "Welsh Terrier",
  "West Highland White Terrier",
  "Whippet",
  "Wire Fox Terrier",
  "Wirehaired Pointing Griffon",
  "Xoloitzcuintli",
  "Yorkipoo",
  "Yorkshire Terrier",
];

// Case- AND accent-insensitive normalization: lowercase, strip diacritics
// (NFD + remove combining marks) so "Löwchen" matches "lowchen" and "MÉXICO"
// matches "mexico". Also collapses surrounding whitespace.
export function normalizeBreed(str) {
  return String(str ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

// Short, tidy default shown before the user types (the full A–Z list reads busy).
// Order is the display order; every entry must also exist in DOG_BREEDS.
export const COMMON_BREEDS = [
  "Labrador Retriever",
  "Golden Retriever",
  "German Shepherd Dog",
  "Poodle",
  "French Bulldog",
  "Bulldog",
  "Beagle",
  "Dachshund",
  "Chihuahua",
  "Yorkshire Terrier",
  "Shih Tzu",
  "Border Collie",
  "Siberian Husky",
];

// Display label for a stored (English) breed value. `t` is the react-i18next translate fn; a
// missing translation (t returns the key) or no `t` falls back to the stored English name. The
// pinned "Mixed Breed" value shows its localized label.
export function breedLabel(t, breed) {
  if (!breed || typeof t !== "function") return breed;
  try {
    // Dog breeds translate under trainingUi.breeds, cat breeds under species.catBreeds (0177).
    const keys =
      breed === "Mixed Breed"
        ? ["breedPicker.mixed"]
        : [`trainingUi.breeds.${breed}`, `species.catBreeds.${breed}`];
    for (const key of keys) {
      const v = t(key);
      if (typeof v === "string" && v && v !== key) return v;
    }
    return breed;
  } catch {
    return breed;
  }
}

// The breed list for a species: dog (default) or cat. Species without a list have none (free text).
export function breedCatalog(species) {
  if (species === "cat") return { list: CAT_BREEDS, common: COMMON_CAT_BREEDS };
  return { list: DOG_BREEDS, common: COMMON_BREEDS };
}

// Relevance of a name for a normalized query: 0 = name starts with it,
// 1 = a word in the name starts with it, 2 = appears elsewhere, -1 = no match.
function nameRank(raw, q) {
  const name = normalizeBreed(raw);
  if (name.startsWith(q)) return 0;
  if (name.split(/[\s-]+/).some((w) => w.startsWith(q))) return 1;
  return name.includes(q) ? 2 : -1;
}

// Best rank across the canonical English name and (when `t` is given) the displayed name.
function breedRank(breed, q, t) {
  const en = nameRank(breed, q);
  if (!t) return en;
  const label = breedLabel(t, breed);
  if (label === breed) return en;
  const loc = nameRank(label, q);
  if (en < 0) return loc;
  if (loc < 0) return en;
  return Math.min(en, loc);
}

// Filter the canonical list by a query, case/accent-insensitive. Results are
// ranked by relevance (prefix > word-start > substring), then popular breeds
// first, then A–Z — so "gold" puts Golden Retriever / Golden Doodle on top.
// An empty query returns the full list in A–Z order. `limit` (optional) caps
// the result count so the picker can render a bounded list. `t` (optional) also
// matches the localized display names (e.g. "caniche" finds Poodle).
export function filterBreeds(query, limit, t, species) {
  const { list, common } = breedCatalog(species);
  const q = normalizeBreed(query);
  let matches = list;
  if (q) {
    const popular = (b) => {
      const idx = common.indexOf(b);
      return idx === -1 ? common.length : idx;
    };
    matches = list.map((b) => ({ b, r: breedRank(b, q, t) }))
      .filter((x) => x.r >= 0)
      .sort(
        (x, y) =>
          x.r - y.r ||
          popular(x.b) - popular(y.b) ||
          x.b.localeCompare(y.b),
      )
      .map((x) => x.b);
  }
  return typeof limit === "number" ? matches.slice(0, limit) : matches;
}

// True when `query` exactly matches a canonical breed name (normalized), its
// displayed name (when `t` is given) or the pinned "Mixed Breed" option — i.e.
// there is nothing custom to "Use".
export function hasExactBreedMatch(query, t, species) {
  const q = normalizeBreed(query);
  if (!q) return false;
  if (q === normalizeBreed("Mixed Breed")) return true;
  return breedCatalog(species).list.some(
    (b) =>
      normalizeBreed(b) === q || (!!t && normalizeBreed(breedLabel(t, b)) === q),
  );
}
