# Admin console roles (design)

Status: implemented with migration 0168 (hand-applied). Written before the code, as the night-run brief asked.

## Why

Today "admin" is one flag (`user_profiles.is_admin = true` or `role = 'admin'`, read by `app_is_admin()`), and an admin can
do everything: act on reports, decide business requests, search accounts, read the audit log. As soon as a second
person helps (someone answering support, someone moderating at night), they should get only what that job needs.

## The three roles

| Role | Who | Can |
|---|---|---|
| `owner` | the founder | everything below, and is the only one who reads the audit log |
| `moderator` | handles reported content | Moderation (read + hide / remove / dismiss / ban), Overview, Users |
| `support` | answers businesses and users | Business requests (read + approve / reject), Overview, Users |

Permissions (the strings the server checks):

| Permission | owner | moderator | support |
|---|---|---|---|
| `overview.read` | ✓ | ✓ | ✓ |
| `users.read` | ✓ | ✓ | ✓ |
| `reports.read` | ✓ | ✓ | |
| `reports.act` | ✓ | ✓ | |
| `claims.read` | ✓ | | ✓ |
| `claims.decide` | ✓ | | ✓ |
| `audit.read` | ✓ | | |

## Where it lives

- **Data:** a new nullable column `user_profiles.admin_role` (`owner` | `moderator` | `support`, check constraint).
- **Who is an admin is unchanged:** `app_is_admin()` keeps its meaning ("may use the console at all"). It is now also true
  for anyone with an `admin_role`. Nobody loses access: an existing admin (`is_admin` / `role = 'admin'`) with no
  `admin_role` is treated as **`owner`**.
- **`app_admin_role()`** (SECURITY DEFINER, search_path pinned) returns the caller's effective role, or null.
- **`app_admin_can(permission)`** (SECURITY DEFINER) returns true when the caller's role has that permission. The table above
  is written once, in this function.
- **Server-side checks:** every admin API route asks `app_admin_can('<permission>')` (helper `adminOnly(permission)` in
  `src/app/api/utils/adminOnly.js`); a missing permission is a **403**, the same answer a non-admin gets. Before 0168 is
  applied the helper falls back to `app_is_admin()` (everyone is effectively owner, which is today's behaviour), so
  merging the code changes nothing until the migration is applied.
- **Database defence in depth:** the audit log's read policy becomes `app_admin_can('audit.read')`, and the 0167 Overview
  and Users readers check `overview.read` / `users.read`. The older DEFINER helpers (reports 0065/0116, claims 0125) keep
  their `app_is_admin()` gate; the route in front of each one checks the narrower permission.
- **The console** asks `GET /api/admin/me` (`{ role, permissions }`) and shows only the sections the role can open. A
  section opened by URL without the permission shows the existing "no access" state (its API answered 403).
- **Report alerts** (bell + email, `app_admin_recipients()`) go to owners and moderators, never to support, and never to
  the directory's system account (2147000001, `role = 'admin'` since 0124 only so it can own unclaimed listings; it cannot
  sign in and its `@pawpi.system` address has no inbox).
- **The admin host's sign-in** is unchanged: any console role can sign in (`app_is_admin()`).

## Assigning a role (by hand, SQL editor, owner only)

```sql
-- make someone a moderator (they also need a password to sign in on the admin host)
update user_profiles set admin_role = 'moderator' where username = '<their handle>';
-- remove the role (they can no longer use the console unless is_admin / role='admin' is also set)
update user_profiles set admin_role = null where username = '<their handle>';
```

There is no role-management screen on purpose: who can do what is decided rarely, and a screen that can create owners is
one more thing to protect. If one is needed later it should be owner-only, audited (`role_change` action), and refuse to
remove the last owner.

## Not in scope

Per-permission audit of reads, time-limited roles, a second factor (see `docs/admin-console-next.md`).
