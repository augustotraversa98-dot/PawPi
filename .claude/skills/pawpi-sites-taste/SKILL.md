---
name: pawpi-sites-taste
description: Design and copy rules for PawPi Sites (the business websites at /sitio/<slug>, their templates in anything/apps/web/src/lib/sites/render.js, the directory pages in hubs.js, and the site assistant in assistant.js). Use whenever you change how a business site looks, reads or is laid out, add a template or section, or edit the copy the assistant writes for businesses.
---

# PawPi Sites taste

An adapted copy of the MIT-licensed tasteskill 2.5.1 (Leonxlnx/taste-skill, see `UPSTREAM.md` and `LICENSE`).
The reference files in `references/` are upstream text, unchanged. They describe a kit of scripts and assets that
is **not** copied here; read them for the rules and reasoning, and skip any step that runs `<skill>/scripts/...`
or copies `<skill>/assets/...`.

## What wins

1. **`pawpi-brand-kit/BRAND-GUIDELINES.md` and the repo `CLAUDE.md`** for anything PawPi-branded (the directory
   pages, the "Hecho con PawPi" footer, the panel). A business's own site uses the business's own colours and the
   font pairs in `src/lib/sites/fonts.js`.
2. **This file.**
3. The upstream references.

## PawPi overrides of upstream rules

- **No third-party requests on a public site page.** Fonts are self-hosted from `/fonts/` (never Google Fonts
  CDN), images come from our storage, no client JavaScript beyond what the page already has. The test
  `publicPagesNoThirdParty` enforces it. Upstream's Google Fonts links, Unsplash, picsum and Wikimedia lookups do
  not apply.
- **No fake or stand-in data.** Upstream fills a page with licensed stand-in photographs and "plausible" hours and
  prices marked `data-assumed`. We never do: a business site shows only what the business entered. A section with
  nothing in it is left out, and the panel tells the owner what to add (the assistant's next-step chips).
- **Real contact details.** Upstream rule 9 (no real phone, contacts on `.example`, no house number) is for demo
  pages. A PawPi site is a real business: show its real phone, WhatsApp and full address.
- **Every word ships in Spanish (es-AR, the default) and English.** Copy lives in `src/lib/sites/copy.js`.
- **No hooks, no build gate.** Check a change with the vitest suite (`npx vitest run src/lib/sites`) and a
  Playwright screenshot at 1440, 768 and 390 wide.

## Rules we keep (the parts that make a site worth paying for)

Page kinds, from upstream section 1: a vet, groomer, walker or daycare is a **service**; a pet shop is a
**place** that also sells online; a shelter is a **place** whose "product" is its pets.

- **The kind decides the page.** Photographs lead on every kind we serve. No shader effects, scenes, grain or
  gradients: flat brand grounds, the business's photographs, type, and quiet hover motion (`motion.md`).
- **The first screen** says what and where in plain words, holds one hard fact (a price, the neighbourhood, a free
  slot, "4 perros en adopción") and one main action.
- **The h1 names the category and the place** ("Veterinaria en Palermo"), 2 to 8 words, never a slogan
  (`copy.md`, rule 1). The tagline sits under it.
- **One main action a page, one wording everywhere:** Reservar turno, Comprar, Conocer a <nombre>, Cómo llegar.
  Buttons are a verb plus what you get; never "Ver más", "Descubrir", "Learn more" (`copy.md`, rule 4).
- **Every heading has a noun:** Servicios y precios, Horarios, Productos, Mascotas en adopción, Cómo llegar,
  Preguntas.
- **No caption under a photograph.**
- **Equal left and right edges; each section about one or two screens tall at 1440x900;** nothing cut off at 390.
- **Hover:** cards lift 2px, photos zoom 1.02 inside their frame, buttons step on hover and press on click.
  Honour `prefers-reduced-motion`.
- **Plain copy, no AI tells:** no "experiencia única", "pasión", "cuidamos lo que más querés", no three-adjective
  lists, no exclamation marks (`copy-tells.md`). Write like the owner talking to a neighbour.
- **Speed:** a site page stays small (`perf.md`): self-hosted woff2, sized images with `loading="lazy"` below the
  first screen, no layout shift.

## Where the rules live in code

- Templates and sections: `src/lib/sites/render.js` (themes per business type), CSS inline in the same file.
- Directory pages: `src/lib/sites/hubs.js`.
- The site assistant's prompt (what it writes for owners): `src/lib/sites/assistant.js`. Its copy rules mirror the
  copy rules above; change both together.

## Reading order for a bigger change

`references/copy.md` and `copy-tells.md` (words), `layout-v4.md` and `sections.md` (place and service plans),
`motion.md` (hover and entrance), `perf.md`, then `photos.md` for how photographs are framed (ignore its search
and stand-in steps).
