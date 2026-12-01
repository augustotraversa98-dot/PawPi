// LEGACY entry (removed in step 4 of the admin console move). The console now lives at /moderation on the admin host
// (see api/utils/adminHost.js); with ADMIN_CONSOLE_HOST unset this old path keeps serving the same page, and with it set
// the server answers 404 here before the page is reached.
export { default } from "../../moderation/page";
