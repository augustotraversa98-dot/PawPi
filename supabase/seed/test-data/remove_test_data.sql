-- Remove the whole test-data world created by migration 0191, in one transaction.
--
-- Run it in the Supabase SQL editor (or ask Claude to run it). It deletes ONLY rows that belong to the test businesses
-- (providers.external_source = 'pawpi_test') and the system account `pawpi_test_data`, plus any booking, walk request or
-- comment someone made AT a test business while testing. Nothing else of a real user is touched: their pets, logs and
-- reminders stay. The sees_test_data column stays (harmless, all false afterwards), so 0191's verify will read FAIL —
-- that is expected after removal.
--
-- Re-runnable: a second run deletes nothing.
begin;

create temporary table _test_providers on commit drop as
  select id from providers where external_source = 'pawpi_test';

-- Bookings made at a test business (would otherwise survive as orphan appointments: the FK is ON DELETE SET NULL).
delete from vet_appointments where provider_id in (select id from _test_providers);
-- Tables whose FK to providers has no ON DELETE action.
delete from walk_requests where target_provider_id in (select id from _test_providers)
                           or accepted_provider_id in (select id from _test_providers);
delete from provider_post_comments where provider_id in (select id from _test_providers);

-- Everything else hangs off providers with ON DELETE CASCADE: locations, availability, services, products,
-- capabilities, staff, adoption listings (+ applications and favorites), reviews, orders' provider rows.
delete from providers where id in (select id from _test_providers);

delete from user_profiles where username = 'pawpi_test_data' and id = 2147000002;
delete from auth_users where id = 2147000002 and email = 'test-data@pawpi.system';

update user_profiles set sees_test_data = false where sees_test_data;

select
  (select count(*) from providers where external_source = 'pawpi_test') as test_providers_left,
  (select count(*) from user_profiles where username = 'pawpi_test_data') as system_account_left,
  (select count(*) from user_profiles where sees_test_data) as viewers_left;

commit;
