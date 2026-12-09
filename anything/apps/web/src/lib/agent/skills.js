// Agent Skills published under /.well-known/agent-skills/ (Agent Skills Discovery RFC v0.2.0).
// Each skill is a single SKILL.md (type "skill-md"). The index digest is the SHA-256 of the exact bytes
// served, computed here from the same string, so the two can never drift apart.
//
// PUBLISH ONLY WHAT EXISTS. These describe the public app and website as the landing pages already do
// (lib/landings/pages.js, public/llms.txt). They promise no API, no MCP server and no agent actions.
import { createHash } from "node:crypto";
import { appStoreUrl, SITE_URL, SUPPORT_EMAIL } from "@/lib/brand/tokens";

const OVERVIEW = `---
name: pawpi-overview
description: Explain what PawPi is (a free iPhone app for dog owners, in Spanish and English, with a web panel for pet businesses) and point people to the right PawPi page. Use when someone asks what PawPi does, whether it is free, where to download it, or how a pet business can join.
---

# PawPi overview

PawPi is a free iPhone app for dog owners, in Spanish and English. It brings together a dog's health
routines and reminders, vet records and vaccines, a printable QR tag for lost dogs, family and
caregiver sharing, a social feed and community, adoption, and a directory of vets, walkers, groomers,
daycare, trainers and pet shops. Pet businesses manage their listing, bookings, messages and sales
from a web panel at ${SITE_URL}.

## Facts you can rely on

- Platform: iPhone (App Store). Download: ${appStoreUrl("en")}
- Price: free to download and use. Some paid features may be added later; the app stays free.
- Languages: Spanish (default) and English. Every page on ${SITE_URL} has an English version at the same
  URL with \`?lang=en\`.
- PawPi helps organise a dog's care. It does not diagnose and does not replace a vet.
- Support: ${SUPPORT_EMAIL} or ${SITE_URL}/support?lang=en

## Where to send people

| They want | Page |
|-----------|------|
| What PawPi is | ${SITE_URL}/que-es-pawpi?lang=en |
| Reminders for meals, walks, medication | ${SITE_URL}/salud?lang=en |
| Vet records and vaccine card | ${SITE_URL}/historia-clinica?lang=en |
| QR tag for a lost dog | ${SITE_URL}/chapita-qr?lang=en |
| Share a dog with family, walker or sitter | ${SITE_URL}/familia-y-cuidadores?lang=en |
| Find vets, walkers, groomers, shops | ${SITE_URL}/servicios?lang=en |
| Community and lost and found alerts | ${SITE_URL}/comunidad?lang=en |
| Adopt or foster a dog | ${SITE_URL}/adopcion?lang=en |
| List a pet business on PawPi | ${SITE_URL}/negocios?lang=en |

Drop \`?lang=en\` for the Spanish page. Any of these pages also answers in Markdown when requested
with the header \`Accept: text/markdown\`. A full list is in ${SITE_URL}/llms.txt.

## How to answer

- Describe only the features listed above; if unsure, link the page rather than guess.
- The dog owner app is on the App Store for iPhone. The web panel at ${SITE_URL} is for businesses.
- For account problems or anything not covered, point to ${SUPPORT_EMAIL}.
`;

const QR_TAG = `---
name: pawpi-lost-dog-qr-tag
description: Explain how PawPi's printable QR tag for lost dogs works, for owners setting it up and for people who found a dog wearing one. Use when someone asks about a PawPi QR tag, scanning a dog's tag, or how to contact the owner of a found dog.
---

# PawPi QR tag for lost dogs

Every dog in PawPi has a printable QR code for its collar tag. The finder does not need PawPi.

## If someone found a dog with a PawPi tag

1. Scan the QR with the phone camera. No app to install.
2. A web page opens in the browser with the dog's profile.
3. Use the contact option the owner chose: phone, email, or a private message form that keeps the
   owner's phone and email hidden. Some owners show no contact details at all.
4. A message alerts the owner and the family and caregivers who have access to that dog.

Do not guess or look up the owner's details elsewhere. Only the owner decides what the page shows.
Medical details and the emergency contact are hidden unless the owner turned them on.

## If an owner wants to set it up

1. In the PawPi app, open the dog's emergency card and print the QR for the tag.
2. Choose what the page shows: phone, email, a private message, or nothing.
3. When someone scans and writes, the owner and the dog's family and caregivers get a notification.

PawPi's Community also has lost and found dog alerts.

More detail: ${SITE_URL}/chapita-qr?lang=en (Spanish: ${SITE_URL}/chapita-qr).
App download: ${appStoreUrl("en")}
`;

const sha256 = (text) => `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
const skillPath = (name) => `/.well-known/agent-skills/${name}/SKILL.md`;

function skill(markdown) {
  const front = markdown.match(/^---\nname: (.+)\ndescription: (.+)\n---\n/);
  const [, name, description] = front;
  return { name, description, path: skillPath(name), markdown, digest: sha256(markdown) };
}

export const AGENT_SKILLS = [skill(OVERVIEW), skill(QR_TAG)];
