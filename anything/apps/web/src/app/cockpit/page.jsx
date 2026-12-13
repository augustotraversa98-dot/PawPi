import CockpitConsole from "./CockpitConsole";

// /cockpit — every outside tool's headline numbers in one page, on the admin console host (served to a confirmed admin
// session only, adminConsoleAuth.js).
export default function CockpitPage() {
  return <CockpitConsole />;
}
