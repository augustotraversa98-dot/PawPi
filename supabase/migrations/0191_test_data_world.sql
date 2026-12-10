-- 0191 — a clearly-fake "test world" in Buenos Aires so the owner can try PawPi as if it were fully live.
--
-- WHAT IT ADDS
--   1. user_profiles.sees_test_data (boolean, default false). Only accounts with this flag see test providers in
--      discovery, search, open-slot search, product search and adoption browse. Every real account keeps the default,
--      so for them nothing changes: test providers are is_demo (0111) and every global surface already excludes those.
--   2. A system account `pawpi_test_data` (auth 2147000002 / profile 2147000002, is_demo) that owns the test providers,
--      mirroring the directory's system account (0124, 2147000001). It has no password and cannot sign in.
--   3. 13 test businesses around Palermo / Belgrano / Colegiales / Villa Crespo / Núñez / Recoleta / Caballito:
--      3 vets, 2 groomers, 1 walker, 1 sitter, 1 daycare, 1 trainer, 2 pet shops, 1 shelter, 1 home-visit vet. Each has a
--      location with opening hours, bookable weekly availability, services with ARS prices, and (shops/vets) products in
--      stock. The shelter lists 8 dogs up for adoption.
--   4. Turns the flag on for the owner's own account (profile 99) only.
--   Sections 2-4 only run where profile 99 exists (production); a fresh database gets just the column.
--
-- HOW TEST DATA IS MARKED (every row, so it can never be mistaken for a real business)
--   providers.is_demo = true, providers.external_source = 'pawpi_test', name ends in "(prueba)", slug starts "prueba-",
--   bio starts "[PRUEBA]". Phones use the fictional 5555-01xx range. No provider_sites row is created, so none of them
--   gets a public web page, a sitemap entry or a search-engine listing. Demand signals are not recorded for viewers
--   with sees_test_data (route code), and the insights aggregates (0182) never read providers.
--
-- REMOVAL: supabase/seed/test-data/remove_test_data.sql deletes all of it (and any booking made at a test business)
-- in one transaction. Real users' rows are never touched by this file or by the removal script.
--
-- PURELY ADDITIVE and idempotent: the column uses IF NOT EXISTS, the system account and the dataset are skipped when
-- they already exist. No table, policy or function is created, so no RLS/grant rule applies. Verify: supabase/verify_0191.sql.

begin;

-- ── 1. the viewer flag ────────────────────────────────────────────────────────
alter table user_profiles add column if not exists sees_test_data boolean not null default false;

comment on column user_profiles.sees_test_data is
  'True only for the owner''s own testing accounts. These viewers also see is_demo test providers (external_source '
  '= ''pawpi_test'') in discovery and search. Default false for every real account. Set by 0191 and by hand only.';

create index if not exists idx_user_profiles_sees_test_data on user_profiles (auth_user_id) where sees_test_data;

-- ── 2. the system account that owns the test businesses ──────────────────────
-- Sections 2 and 3 run only where the owner's account (profile 99) exists, i.e. production. A fresh database (the CI
-- integration harness, a new environment) gets the column and nothing else, so no test ever sees these rows.
do $$
begin
  if exists (select 1 from user_profiles where id = 99)
     and not exists (select 1 from user_profiles where username = 'pawpi_test_data') then
    insert into auth_users(id, name, email)
      values (2147000002, 'PawPi Test Data', 'test-data@pawpi.system');
    insert into user_profiles(id, auth_user_id, role, username, full_name, onboarding_completed, is_demo)
      values (2147000002, 2147000002, 'business', 'pawpi_test_data', 'PawPi datos de prueba', true, true);
  end if;
end $$;

-- ── 3. the dataset ───────────────────────────────────────────────────────────
-- One jsonb document drives the inserts so the data stays readable. Weekdays in `avail` are 0=Mon..6=Sun
-- (utils/availability.js). Prices are ARS in cents (35000 ARS = 3500000).
do $$
declare
  v_owner  int;
  v_pid    int;
  v_lid    int;
  p        jsonb;
  x        jsonb;
  d        int;
  i        int;
  v_data   jsonb := $json$
[
 {"key":"vet-ombu","type":"vet","caps":["vet","pharmacy","shop"],"auto":true,
  "name":"Veterinaria Ombú (prueba)",
  "bio":"[PRUEBA] Clínica de prueba de PawPi, no es un negocio real. Consultas, vacunas, cirugía y farmacia en Palermo.",
  "loc":{"name":"Sede Palermo","address":"Gurruchaga 1540, Palermo, CABA","lat":-34.5886,"lng":-58.4297,"phone":"+54 11 5555-0101",
         "hours":{"mon":"09:00-20:00","tue":"09:00-20:00","wed":"09:00-20:00","thu":"09:00-20:00","fri":"09:00-20:00","sat":"09:00-14:00","sun":"closed"}},
  "avail":[{"days":[0,1,2,3,4],"from":"09:00","to":"20:00","slot":30},{"days":[5],"from":"09:00","to":"14:00","slot":30}],
  "services":[["Consulta general",30,3800000,"Revisión completa, peso y plan de vacunas."],
              ["Vacuna séxtuple",20,2800000,"Incluye aplicación y registro en la libreta."],
              ["Vacuna antirrábica",15,1800000,"Obligatoria una vez por año."],
              ["Desparasitación interna",15,1200000,"Según peso del perro o gato."],
              ["Ecografía abdominal",40,4500000,"Con informe el mismo día."],
              ["Análisis de sangre completo",20,3200000,"Resultados en 24 horas."],
              ["Castración perro mediano",120,18000000,"Incluye prequirúrgico y control a los 10 días."]],
  "products":[["NexGard Spectra 7,6-15 kg","Antiparasitario masticable, 1 comprimido",1750000,null,24,"antiparasitarios","NexGard",false],
              ["Simparica Trio 10-20 kg","Antiparasitario masticable mensual, 3 comprimidos",4900000,5400000,12,"antiparasitarios","Simparica",false],
              ["Bravecto 10-20 kg","Protección contra pulgas y garrapatas por 12 semanas",4500000,null,8,"antiparasitarios","Bravecto",false],
              ["Royal Canin Gastrointestinal 2 kg","Alimento medicado, requiere receta",3600000,null,6,"alimento medicado","Royal Canin",true],
              ["Collar isabelino talle M","Para después de cirugías",950000,null,15,"accesorios",null,false]]},

 {"key":"vet-jacaranda","type":"vet","caps":["vet","telehealth"],"auto":false,
  "name":"Clínica Veterinaria Jacarandá (prueba)",
  "bio":"[PRUEBA] Clínica de prueba de PawPi, no es un negocio real. Guardia hasta medianoche y especialistas en Belgrano.",
  "loc":{"name":"Sede Belgrano","address":"Av. Cabildo 2240, Belgrano, CABA","lat":-34.5627,"lng":-58.4562,"phone":"+54 11 5555-0102",
         "hours":{"mon":"08:00-24:00","tue":"08:00-24:00","wed":"08:00-24:00","thu":"08:00-24:00","fri":"08:00-24:00","sat":"10:00-22:00","sun":"10:00-22:00"}},
  "avail":[{"days":[0,1,2,3,4],"from":"08:00","to":"21:00","slot":30},{"days":[5,6],"from":"10:00","to":"18:00","slot":30}],
  "services":[["Consulta general",30,4200000,"Atención con turno o por orden de llegada."],
              ["Consulta de guardia",30,6500000,"Atención prioritaria fuera de horario."],
              ["Consulta dermatológica",40,5500000,"Especialista en piel y alergias."],
              ["Consulta cardiológica con electrocardiograma",45,7800000,"Ideal para perros mayores de 8 años."],
              ["Videoconsulta",20,2500000,"Orientación por video, sin revisión física."],
              ["Limpieza dental con anestesia",90,16000000,"Incluye prequirúrgico."]],
  "products":[]},

 {"key":"vet-ceibo","type":"vet","caps":["vet"],"auto":true,
  "name":"Vet a Domicilio Ceibo (prueba)",
  "bio":"[PRUEBA] Veterinaria de prueba de PawPi, no es real. Atención a domicilio en Colegiales, Chacarita y Villa Urquiza.",
  "loc":{"name":"Base Colegiales","address":"Federico Lacroze 3050, Colegiales, CABA","lat":-34.5746,"lng":-58.4488,"phone":"+54 11 5555-0103",
         "hours":{"mon":"10:00-19:00","tue":"10:00-19:00","wed":"10:00-19:00","thu":"10:00-19:00","fri":"10:00-19:00","sat":"closed","sun":"closed"}},
  "avail":[{"days":[0,1,2,3,4],"from":"10:00","to":"19:00","slot":60}],
  "services":[["Consulta a domicilio",60,5500000,"Incluye traslado dentro de la zona."],
              ["Vacunación a domicilio",45,4000000,"Vacuna no incluida en el precio."],
              ["Control de cachorro a domicilio",60,5000000,"Peso, desparasitación y plan sanitario."]],
  "products":[]},

 {"key":"groom-lapacho","type":"groomer","caps":["groomer"],"auto":true,
  "name":"Peluquería Canina Lapacho (prueba)",
  "bio":"[PRUEBA] Peluquería de prueba de PawPi, no es real. Baño, corte y spa en Villa Crespo.",
  "loc":{"name":"Local Villa Crespo","address":"Thames 540, Villa Crespo, CABA","lat":-34.5969,"lng":-58.4343,"phone":"+54 11 5555-0104",
         "hours":{"mon":"closed","tue":"10:00-19:00","wed":"10:00-19:00","thu":"10:00-19:00","fri":"10:00-19:00","sat":"09:00-17:00","sun":"closed"}},
  "avail":[{"days":[1,2,3,4],"from":"10:00","to":"19:00","slot":60},{"days":[5],"from":"09:00","to":"17:00","slot":60}],
  "services":[["Baño perro chico",60,2200000,"Hasta 10 kg. Incluye secado y perfume."],
              ["Baño y corte perro mediano",90,3500000,"De 10 a 25 kg."],
              ["Baño y corte perro grande",120,4800000,"Más de 25 kg."],
              ["Deslanado",90,4000000,"Para razas de doble manto."],
              ["Corte de uñas",15,800000,"Sin turno de lunes a sábado."]],
  "products":[]},

 {"key":"groom-tipa","type":"groomer","caps":["groomer"],"auto":false,
  "name":"Baño y Corte Tipa (prueba)",
  "bio":"[PRUEBA] Peluquería de prueba de PawPi, no es real. Estética canina y felina en Recoleta.",
  "loc":{"name":"Local Recoleta","address":"Av. Las Heras 2010, Recoleta, CABA","lat":-34.5893,"lng":-58.3977,"phone":"+54 11 5555-0105",
         "hours":{"mon":"09:00-18:00","tue":"09:00-18:00","wed":"09:00-18:00","thu":"09:00-18:00","fri":"09:00-18:00","sat":"09:00-13:00","sun":"closed"}},
  "avail":[{"days":[0,1,2,3,4],"from":"09:00","to":"18:00","slot":60},{"days":[5],"from":"09:00","to":"13:00","slot":60}],
  "services":[["Baño gato",60,3000000,"Con manejo suave y sin sedación."],
              ["Baño y corte de raza",120,5200000,"Caniche, schnauzer, yorkshire y otras."],
              ["Spa: hidratación y limpieza de oídos",45,2000000,"Se suma a cualquier baño."]],
  "products":[]},

 {"key":"walk-palo-borracho","type":"walker","caps":["walker"],"auto":true,
  "name":"Paseos Palo Borracho (prueba)",
  "bio":"[PRUEBA] Paseador de prueba de PawPi, no es real. Paseos grupales e individuales por los Bosques de Palermo.",
  "loc":{"name":"Punto de encuentro Plaza Italia","address":"Av. Sarmiento 2601, Palermo, CABA","lat":-34.5809,"lng":-58.4207,"phone":"+54 11 5555-0106",
         "hours":{"mon":"07:00-19:00","tue":"07:00-19:00","wed":"07:00-19:00","thu":"07:00-19:00","fri":"07:00-19:00","sat":"08:00-12:00","sun":"closed"}},
  "avail":[{"days":[0,1,2,3,4],"from":"07:00","to":"19:00","slot":60},{"days":[5],"from":"08:00","to":"12:00","slot":60}],
  "services":[["Paseo grupal 1 hora",60,650000,"Grupos de hasta 6 perros sociables."],
              ["Paseo individual 1 hora",60,900000,"Ideal para perros reactivos o mayores."],
              ["Paseo corto 30 minutos",30,500000,"Para cachorros o días de calor."]],
  "products":[]},

 {"key":"sit-aromo","type":"sitter","caps":["sitter"],"auto":false,
  "name":"Cuidadora Aromo (prueba)",
  "bio":"[PRUEBA] Cuidadora de prueba de PawPi, no es real. Visitas a domicilio y estadías en casa en Caballito.",
  "loc":{"name":"Caballito","address":"Av. Rivadavia 5020, Caballito, CABA","lat":-34.6180,"lng":-58.4398,"phone":"+54 11 5555-0107",
         "hours":{"mon":"08:00-21:00","tue":"08:00-21:00","wed":"08:00-21:00","thu":"08:00-21:00","fri":"08:00-21:00","sat":"08:00-21:00","sun":"08:00-21:00"}},
  "avail":[{"days":[0,1,2,3,4,5,6],"from":"08:00","to":"21:00","slot":60}],
  "services":[["Visita a domicilio 45 minutos",45,1500000,"Comida, agua, juego y fotos por WhatsApp."],
              ["Dos visitas por día",90,2600000,"Mañana y tarde."],
              ["Estadía nocturna en mi casa",720,4000000,"Precio por noche. Máximo 2 perros."]],
  "products":[]},

 {"key":"daycare-nandubay","type":"daycare","caps":["daycare"],"auto":true,
  "name":"Guardería Ñandubay (prueba)",
  "bio":"[PRUEBA] Guardería de prueba de PawPi, no es real. Jardín techado y patio al aire libre en Villa Urquiza.",
  "loc":{"name":"Guardería Villa Urquiza","address":"Av. Triunvirato 4380, Villa Urquiza, CABA","lat":-34.5735,"lng":-58.4869,"phone":"+54 11 5555-0108",
         "capacity":20,
         "hours":{"mon":"07:30-20:00","tue":"07:30-20:00","wed":"07:30-20:00","thu":"07:30-20:00","fri":"07:30-20:00","sat":"closed","sun":"closed"}},
  "avail":[{"days":[0,1,2,3,4],"from":"07:30","to":"10:30","slot":30}],
  "services":[["Jornada completa",600,2500000,"De 8 a 18 h, con almuerzo y siesta."],
              ["Media jornada",300,1600000,"Mañana o tarde."],
              ["Pase de 10 jornadas",600,21000000,"Válido por 60 días."]],
  "products":[]},

 {"key":"train-tala","type":"trainer","caps":["trainer"],"auto":false,
  "name":"Adiestramiento Tala (prueba)",
  "bio":"[PRUEBA] Adiestrador de prueba de PawPi, no es real. Educación en positivo para cachorros y adultos.",
  "loc":{"name":"Parque Saavedra","address":"Av. García del Río 4050, Saavedra, CABA","lat":-34.5551,"lng":-58.4862,"phone":"+54 11 5555-0109",
         "hours":{"mon":"closed","tue":"closed","wed":"16:00-20:00","thu":"16:00-20:00","fri":"16:00-20:00","sat":"09:00-13:00","sun":"09:00-13:00"}},
  "avail":[{"days":[2,3,4],"from":"16:00","to":"20:00","slot":60},{"days":[5,6],"from":"09:00","to":"13:00","slot":60}],
  "services":[["Evaluación inicial",60,2000000,"Charlamos sobre la conducta y armamos un plan."],
              ["Clase individual",60,3000000,"En el parque o a domicilio."],
              ["Curso para cachorros (4 clases)",60,9500000,"Socialización, pis y caca, y paseo con correa."]],
  "products":[]},

 {"key":"shop-quebracho","type":"shop","caps":["shop"],"auto":true,
  "name":"Pet Shop Quebracho (prueba)",
  "bio":"[PRUEBA] Pet shop de prueba de PawPi, no es real. Alimentos, accesorios y juguetes en Núñez.",
  "loc":{"name":"Local Núñez","address":"Av. Cabildo 3820, Núñez, CABA","lat":-34.5463,"lng":-58.4628,"phone":"+54 11 5555-0110",
         "hours":{"mon":"09:00-20:00","tue":"09:00-20:00","wed":"09:00-20:00","thu":"09:00-20:00","fri":"09:00-20:00","sat":"09:00-18:00","sun":"closed"}},
  "avail":[],
  "services":[["Envío a domicilio",null,350000,"Gratis en compras de más de 60.000 pesos en Núñez y Belgrano."]],
  "products":[["Royal Canin Medium Adult 15 kg","Alimento para perros adultos de 11 a 25 kg",9500000,10400000,10,"alimento","Royal Canin",false],
              ["Pro Plan Puppy Razas Medianas 3 kg","Alimento para cachorros",3800000,null,14,"alimento","Pro Plan",false],
              ["Eukanuba Adulto Razas Grandes 15 kg","Alimento para perros adultos grandes",8700000,null,5,"alimento","Eukanuba",false],
              ["Old Prince Cordero y Arroz 15 kg","Alimento para perros adultos",5900000,null,9,"alimento","Old Prince",false],
              ["Kong Classic talle M","Juguete rellenable de goma",2100000,null,18,"juguetes","Kong",false],
              ["Correa retráctil 5 m","Para perros de hasta 25 kg",950000,null,11,"accesorios",null,false],
              ["Cama acolchada talle L","Funda lavable, 90 x 70 cm",4800000,5600000,4,"camas",null,false],
              ["Pretal acolchado talle M","Ajustable, con reflectivos",1450000,null,0,"accesorios",null,false]]},

 {"key":"shop-algarrobo","type":"shop","caps":["shop"],"auto":true,
  "name":"Alimentos Algarrobo (prueba)",
  "bio":"[PRUEBA] Pet shop de prueba de PawPi, no es real. Alimento para perros y gatos con envío en el día en Almagro.",
  "loc":{"name":"Local Almagro","address":"Av. Corrientes 4120, Almagro, CABA","lat":-34.6035,"lng":-58.4215,"phone":"+54 11 5555-0111",
         "hours":{"mon":"10:00-19:00","tue":"10:00-19:00","wed":"10:00-19:00","thu":"10:00-19:00","fri":"10:00-19:00","sat":"10:00-14:00","sun":"closed"}},
  "avail":[],
  "services":[],
  "products":[["Excellent Gato Adulto 7,5 kg","Alimento para gatos adultos",4200000,null,8,"alimento","Excellent",false],
              ["Royal Canin Indoor 7,5 kg","Alimento para gatos de interior",7900000,null,6,"alimento","Royal Canin",false],
              ["Piedras sanitarias 4 kg","Aglomerantes, sin perfume",900000,null,30,"higiene",null,false],
              ["Pro Plan Adulto Razas Pequeñas 7,5 kg","Alimento para perros adultos chicos",6300000,6900000,7,"alimento","Pro Plan",false],
              ["Snacks dentales x 7","Para perros medianos",650000,null,25,"snacks",null,false]]},

 {"key":"shelter-patitas","type":"adoption","caps":["adoption"],"auto":false,
  "name":"Refugio Patitas del Sur (prueba)",
  "bio":"[PRUEBA] Refugio de prueba de PawPi, no es real. Perros rescatados que buscan familia, con entrevista previa.",
  "loc":{"name":"Refugio","address":"Av. Pedro de Mendoza 1800, La Boca, CABA","lat":-34.6345,"lng":-58.3632,"phone":"+54 11 5555-0112",
         "hours":{"mon":"closed","tue":"closed","wed":"closed","thu":"closed","fri":"closed","sat":"11:00-17:00","sun":"11:00-17:00"}},
  "avail":[],
  "services":[],
  "products":[],
  "dogs":[["Toto","Mestizo",2,0,"male","medium","Lo rescataron en Barracas. Le encanta correr y ya sabe sentarse.",true,false,true,"high","up_to_date",false],
          ["Luna","Mestiza tipo labrador",4,0,"female","large","Tranquila y cariñosa, ideal para una familia con chicos.",true,true,true,"medium","up_to_date",false],
          ["Pipa","Mestiza",0,5,"female","small","Cachorra juguetona, ya usa el diario para el pis.",true,null,true,"high","partial",false],
          ["Rocco","Ovejero alemán",7,0,"male","large","Perro senior, muy obediente. Necesita patio.",null,false,false,"low","up_to_date",true],
          ["Nina","Caniche toy",9,0,"female","small","Busca un hogar tranquilo para su vejez.",true,true,true,"low","up_to_date",true],
          ["Bruno","Mestizo tipo pitbull",3,0,"male","large","Muy sociable con personas, mejor como único perro.",null,false,false,"medium","up_to_date",false],
          ["Mora","Mestiza",1,6,"female","medium","Rescatada de la calle, algo tímida al principio.",true,null,true,"medium","partial",false],
          ["Chispa","Beagle",5,0,"male","medium","Curioso y comilón. Ideal para salir de paseo largo.",true,true,true,"high","unknown",false]]},

 {"key":"vet-nire","type":"vet","caps":["vet","groomer"],"auto":true,
  "name":"Centro Veterinario Ñire (prueba)",
  "bio":"[PRUEBA] Veterinaria de prueba de PawPi, no es real. Clínica y peluquería en Vicente López.",
  "loc":{"name":"Sede Vicente López","address":"Av. Maipú 1250, Vicente López, Buenos Aires","lat":-34.5268,"lng":-58.4752,"phone":"+54 11 5555-0113",
         "hours":{"mon":"09:00-19:00","tue":"09:00-19:00","wed":"09:00-19:00","thu":"09:00-19:00","fri":"09:00-19:00","sat":"09:00-13:00","sun":"closed"}},
  "avail":[{"days":[0,1,2,3,4],"from":"09:00","to":"19:00","slot":30},{"days":[5],"from":"09:00","to":"13:00","slot":30}],
  "services":[["Consulta general",30,3500000,"Con turno."],
              ["Plan cachorro (3 vacunas + controles)",30,7500000,"Se paga una vez, cubre los primeros 4 meses."],
              ["Baño medicado",60,2800000,"Con champú dermatológico indicado por el veterinario."]],
  "products":[]}
]
$json$;
begin
  if not exists (select 1 from user_profiles where id = 99) then
    raise notice '0191: no owner account here (fresh database), test dataset skipped';
    return;
  end if;
  if exists (select 1 from providers where external_source = 'pawpi_test') then
    raise notice '0191: test dataset already present, skipped';
    return;
  end if;
  select id into v_owner from user_profiles where username = 'pawpi_test_data';

  for p in select * from jsonb_array_elements(v_data) loop
    insert into providers(owner_user_profile_id, provider_type, name, slug, bio, status, is_demo, source,
                          external_source, external_id, claim_status, auto_confirm_bookings, time_zone)
    values (v_owner, p->>'type', p->>'name', 'prueba-' || (p->>'key'), p->>'bio', 'published', true, 'manual',
            'pawpi_test', p->>'key', 'claimed', (p->>'auto')::boolean, 'America/Argentina/Buenos_Aires')
    returning id into v_pid;

    insert into provider_staff(provider_id, user_profile_id, role, status) values (v_pid, v_owner, 'owner', 'active');

    insert into provider_capabilities(provider_id, capability)
      select v_pid, c from jsonb_array_elements_text(p->'caps') c;

    insert into provider_locations(provider_id, name, address, lat, lng, phone, hours_json, capacity)
    values (v_pid, p->'loc'->>'name', p->'loc'->>'address', (p->'loc'->>'lat')::numeric, (p->'loc'->>'lng')::numeric,
            p->'loc'->>'phone', p->'loc'->'hours', (p->'loc'->>'capacity')::int)
    returning id into v_lid;

    for x in select * from jsonb_array_elements(p->'avail') loop
      for d in select (jsonb_array_elements_text(x->'days'))::int loop
        insert into provider_availability(provider_id, weekday, start_time, end_time, slot_minutes, active, location_id)
        values (v_pid, d, (x->>'from')::time, (x->>'to')::time, (x->>'slot')::int, true, v_lid);
      end loop;
    end loop;

    i := 0;
    for x in select * from jsonb_array_elements(p->'services') loop
      insert into provider_services(provider_id, name, duration_min, price_cents, description, active, payment_policy, sort_order,
                                    is_featured, nightly_rate_cents)
      values (v_pid, x->>0, (x->>1)::int, (x->>2)::bigint, x->>3, true, 'none', i, i = 0,
              case when x->>0 ilike 'Estadía nocturna%' then (x->>2)::bigint end);
      i := i + 1;
    end loop;

    i := 0;
    for x in select * from jsonb_array_elements(p->'products') loop
      insert into shop_products(provider_id, name, description, price_cents, compare_at_cents, stock_qty, category, brand, is_rx,
                                currency, active, sort_order, is_featured, species)
      values (v_pid, x->>0, x->>1, (x->>2)::bigint, (x->>3)::bigint, (x->>4)::int, x->>5, x->>6, (x->>7)::boolean,
              'ARS', true, i, i < 2,
              case when x->>0 ~* 'gato|sanitarias' then array['cat'] else array['dog'] end);
      i := i + 1;
    end loop;

    for x in select * from jsonb_array_elements(coalesce(p->'dogs', '[]'::jsonb)) loop
      insert into adoptable_listings(provider_id, name, breed, age_years, age_months, gender, size, story,
                                     good_with_kids, good_with_cats, good_with_dogs, energy_level, vaccination_status,
                                     is_urgent, urgent_reason, adoption_fee_cents, currency, status, placement_type)
      values (v_pid, x->>0, x->>1, (x->>2)::int, (x->>3)::int, x->>4, x->>5, '[PRUEBA] ' || (x->>6),
              (x->>7)::boolean, (x->>8)::boolean, (x->>9)::boolean, x->>10, x->>11,
              (x->>12)::boolean, case when (x->>12)::boolean then 'Perro mayor, lleva más de un año en el refugio' end,
              0, 'ARS', 'available', 'both');
    end loop;
  end loop;
end $$;

-- ── 4. the owner's own testing account ───────────────────────────────────────
-- Profile 99 is the owner's personal account. More accounts: update user_profiles set sees_test_data = true where id = …;
update user_profiles set sees_test_data = true where id = 99 and not sees_test_data;

commit;
