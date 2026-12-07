#!/usr/bin/env node
/**
 * CLI helper for human-first program verification (local or remote Worker).
 *
 * Usage:
 *   node scripts/verify-program.mjs \
 *     --id=ibew-595-alameda \
 *     --status=OPENING_SOON \
 *     --date-state=ANNOUNCED \
 *     --window="March 2027 (1st Tuesday)" \
 *     --notes="Verified on 595jatc.org/applicant-corner; accepts ETA Online Tech Math." \
 *     --url=http://127.0.0.1:8787 \
 *     --secret=$ADMIN_SECRET
 */

function parseArgs(argv) {
  const args = {};
  for (const raw of argv.slice(2)) {
    if (!raw.startsWith("--")) continue;
    const eq = raw.indexOf("=");
    if (eq === -1) {
      args[raw.slice(2)] = true;
    } else {
      args[raw.slice(2, eq)] = raw.slice(eq + 1);
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv);
  const programId = args.id;
  const status = (args.status || "").toUpperCase();
  const baseUrl = (args.url || process.env.AW_API_URL || "http://127.0.0.1:8787").replace(/\/$/, "");
  const secret = args.secret || process.env.ADMIN_SECRET || "";

  if (!programId || !status) {
    console.error(
      "Usage: node scripts/verify-program.mjs --id=<programId> --status=OPEN|OPENING_SOON|YEAR_ROUND|CLOSED|UNANNOUNCED|CHECK_MANUALLY [--date-state=ANNOUNCED|UNANNOUNCED|OPEN|YEAR_ROUND|CLOSED] [--window=...] [--notes=...] [--by=...] [--dispatch] [--url=http://127.0.0.1:8787] [--secret=...]"
    );
    process.exit(1);
  }
  if (!secret) {
    console.error("Missing --secret or ADMIN_SECRET env var.");
    process.exit(1);
  }

  const res = await fetch(`${baseUrl}/api/admin/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Admin-Secret": secret,
    },
    body: JSON.stringify({
      programId,
      status,
      dateState: args["date-state"] || undefined,
      announcedWindow: args.window || "",
      verificationNotes: args.notes || "",
      verifiedBy: args.by || "Ryan O'Toole",
      autoOverrideLocked: args.unlock ? false : true,
      dispatchAlerts: Boolean(args.dispatch),
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`Failed (${res.status}):`, data);
    process.exit(1);
  }
  console.log("Human verification saved:", JSON.stringify(data, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
