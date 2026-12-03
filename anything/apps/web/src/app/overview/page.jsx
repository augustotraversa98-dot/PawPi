import OverviewConsole from "./OverviewConsole";

// /overview — counts only, on the admin console host (served to a confirmed admin session only, adminConsoleAuth.js).
export default function OverviewPage() {
  return <OverviewConsole />;
}
