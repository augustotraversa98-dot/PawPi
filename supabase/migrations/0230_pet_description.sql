-- 0230_pet_description.sql
-- A short public "about" bio for a pet's profile (shown on the pet-profile "Sobre {name}" card). Distinct
-- from pets.notes, which stays private (allergies/medical conditions the owner never intends to share).
-- Plain ALTER on an existing, already-RLS'd table — no new policies needed.

alter table pets add column if not exists description text;
