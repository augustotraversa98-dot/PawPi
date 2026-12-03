import AuditLogConsole from "./AuditLogConsole";

// /audit-log — the admin audit log (0166), on the admin console host only (adminHost.js ADMIN_PAGE_PATHS). The server
// serves this page only to a confirmed admin session (adminConsoleAuth.js); its data comes from the admin-only
// GET /api/admin/audit-log.
export default function AuditLogPage() {
  return <AuditLogConsole />;
}
