import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { adminAllowed } from "@/app/api/utils/adminOnly";
import { recordAdminAction } from "@/app/api/utils/adminAudit";
import {
  openReportIdsFor,
  notifyReportersOfOutcome,
  cleanResolutionNote,
  cleanResolutionPreset,
  reportTargetAuthor,
} from "@/app/api/utils/reportOutcome";
import { invalidateUserTokens } from "@/app/api/utils/tokenRevocation";

// POST /api/admin/reports/[id]/action — act on a report (Guideline 1.2, T2). Admin-only.
//   body { action: 'hide'|'remove'|'dismiss', ban?: boolean, preset?: string, note?: string }
// Routes through the app_admin_action_report() SECURITY DEFINER helper (0065): 'hide'/'remove'
// set the content's hidden_at + flip its open reports to 'actioned'; ban=true also stamps the
// content author's banned_at; 'dismiss' just closes the report.
// Every report this closes (Remove closes all open reports on the same content) is stamped with the moderator's
// one-tap `preset` answer and optional `note`, and its reporter gets a 'report_resolved' notification with the outcome and the note (0207,
// utils/reportOutcome). A removal also tells the content's author ('content_removed'), never who reported it.
// That part is best-effort: it never fails the moderation action.
//
// DB is porsager's tagged-template `sql`.

const ACTIONS = new Set(["hide", "remove", "dismiss"]);

async function POST(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = await resolveUserId(session.user.id);
    if (!userId) {
      return Response.json({ error: "Forbidden" }, { status: 403 });
    }
    // Roles (0168): the narrower permission for this endpoint; app_is_admin() until 0168 is applied.
    if (!(await adminAllowed("reports.act"))) {
      return Response.json({ error: "Forbidden" }, { status: 403 });
    }

    const reportId = Number(params.id);
    if (!Number.isInteger(reportId) || reportId <= 0) {
      return Response.json({ error: "Invalid report id" }, { status: 400 });
    }
    const body = (await request.json().catch(() => ({}))) ?? {};
    const action = body.action;
    const ban = body.ban === true;
    const note = cleanResolutionNote(body.note);
    const preset = cleanResolutionPreset(body.preset, action);
    if (!ACTIONS.has(action)) {
      return Response.json({ error: "Invalid action" }, { status: 400 });
    }

    // Read BEFORE acting: the reports this action is about to close (this one + other open reports on the same content).
    const reportIds = await openReportIdsFor(reportId);
    // ...and who wrote the content, so a removal can tell them (never who reported it).
    const authorId = action === "dismiss" ? null : await reportTargetAuthor(reportId);

    try {
      await sql`SELECT app_admin_action_report(${reportId}, ${action}, ${ban})`;
    } catch (e) {
      if (/report not found/i.test(e.message)) {
        return Response.json({ error: "Report not found" }, { status: 404 });
      }
      throw e;
    }
    // A ban only stamps banned_at (0065) — it does nothing to a session already issued, which would
    // otherwise keep working for up to AUTH_JWT_MAX_AGE_SECONDS (default 30 days). Kill it now, same
    // primitive as a password reset / sign-out-everywhere (utils/tokenRevocation.js). Best-effort: a
    // banned_at stamp that outlives this must never undo the ban itself.
    if (ban && authorId != null) {
      try {
        const [row] = await sql`SELECT auth_user_id FROM user_profiles WHERE id = ${authorId}`;
        if (row?.auth_user_id != null) await invalidateUserTokens(row.auth_user_id);
      } catch (e) {
        console.error("[POST /api/admin/reports/[id]/action] token revocation failed:", e?.message);
      }
    }

    // Audit log (0166): one row per action; a ban is recorded as report_ban with the content action as its decision.
    await recordAdminAction(ban ? "report_ban" : `report_${action}`, {
      targetType: "report",
      targetId: reportId,
      metadata: { decision: action, ban, preset, note: note != null },
    });
    const notified = await notifyReportersOfOutcome({ reportIds, preset, note, authorId, banned: ban });
    return Response.json({ actioned: true, action, ban, notified });
  } catch (error) {
    console.error("[POST /api/admin/reports/[id]/action] Error:", error.message);
    return Response.json({ error: "Failed to action report" }, { status: 500 });
  }
}

const wrappedPOST = withRequestContext(POST);
export { wrappedPOST as POST };
