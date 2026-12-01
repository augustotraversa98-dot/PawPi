import BusinessRequestsConsole from "./BusinessRequestsConsole";

// /business-requests — the review queue for "this is my business" claims, on the admin console host. A thin shell: all
// data and gating live in <BusinessRequestsConsole/>, whose only data source is the admin-only GET
// /api/admin/provider-claims (app_is_admin gate, 0114/0125). A non-admin gets a bare "no access" state with NO claim data.
export default function BusinessRequestsPage() {
  return <BusinessRequestsConsole />;
}
