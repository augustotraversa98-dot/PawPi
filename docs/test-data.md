# Test-data world (migration 0191)

A clearly fake set of Buenos Aires businesses so the owner can try PawPi as if it were fully live: search, booking,
adoption, shop browsing, reminders and voice logging all have something to work with.

## What exists

| Business (all named "… (prueba)") | Type | Area | What you can try |
|---|---|---|---|
| Veterinaria Ombú | vet + pharmacy + shop | Palermo | 7 services (consulta, vacunas, ecografía, castración), auto-confirmed bookings, 5 products (1 Rx) |
| Clínica Veterinaria Jacarandá | vet + telehealth | Belgrano | 6 services incl. guardia and videoconsulta; bookings need confirmation |
| Vet a Domicilio Ceibo | vet | Colegiales | home visits, 60-minute slots |
| Centro Veterinario Ñire | vet + groomer | Vicente López | consulta, plan cachorro, baño medicado |
| Peluquería Canina Lapacho | groomer | Villa Crespo | 5 services by dog size, closed Mondays |
| Baño y Corte Tipa | groomer | Recoleta | cat bath, breed cuts; bookings need confirmation |
| Paseos Palo Borracho | walker | Palermo | group / solo / short walks (walk bookings need walk credits, so expect the "no credits" message) |
| Cuidadora Aromo | sitter | Caballito | visits and overnight stays, every day |
| Guardería Ñandubay | daycare | Villa Urquiza | full / half day, 10-day pass |
| Adiestramiento Tala | trainer | Saavedra | evaluation, class, puppy course; afternoons and weekends |
| Pet Shop Quebracho | shop | Núñez | 8 products (one out of stock, two on sale) + delivery |
| Alimentos Algarrobo | shop | Almagro | 5 dog and cat products |
| Refugio Patitas del Sur | shelter | La Boca | 8 dogs for adoption or foster (2 marked urgent) |

Prices are ARS. No service asks for payment (Mercado Pago is not set up yet), so every booking is "pay in person".

## Who sees it

Only accounts with `user_profiles.sees_test_data = true` (the owner's account, profile 99). For everyone else the businesses
are `is_demo`, which every global surface already hides (0111). None has a `provider_sites` row, so there is no public web
page, sitemap entry or search-engine listing. Searches by a test viewer do not record demand signals, and the anonymous
insights (0182) never read providers.

To let another of your own accounts see it (Supabase SQL editor):

```sql
update user_profiles set sees_test_data = true where id = <profile id>;
```

## How it is marked

`providers.is_demo = true`, `external_source = 'pawpi_test'`, slug `prueba-…`, name ends in "(prueba)", bio and dog stories
start with "[PRUEBA]", phones are in the fictional 5555-01xx range. Owner: the system account `pawpi_test_data`
(id 2147000002), which has no password and cannot sign in.

## Remove it

Run `supabase/seed/test-data/remove_test_data.sql` in the Supabase SQL editor. One transaction; it deletes the 13
businesses with everything hanging off them, any booking made at them, the system account, and clears the viewer flag.
Real users' pets, logs and reminders are untouched.
