// ═══════════════════════════════════════════════════════════════
// ROUTE: /api/v1/health
//
// Lightweight readiness check. Keep this public for infrastructure probes,
// but do not return tenant/project/schedule data from an unauthenticated route.
// ═══════════════════════════════════════════════════════════════

export async function GET() {
  return Response.json({ status: "ok", service: "structum-scheduling" });
}
