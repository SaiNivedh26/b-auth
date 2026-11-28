/** Formats a capture result for the agent. Same output as the local server (mcp-server/bauth_mcp/server.py render()). */
import type { CaptureResult } from "@bauth/shared";

const hhmmss = (ms: number) => new Date(ms).toISOString().slice(11, 19) + " UTC";

export function render(result: CaptureResult): string {
  const parts: string[] = [];
  for (const s of result.sites ?? []) {
    const r: any = s.receipt ?? {};
    const badges = [...new Set((r.steps ?? []).map((x: any) => x.engine))].sort().join(", ");
    const meta = [
      s.layout ? `layout ${s.layout}` : "",
      s.seenAt ? `seen ${hhmmss(s.seenAt)}` : "",
      (s.visits ?? 0) > 1 ? `visited ${s.visits}x` : "",
    ].filter(Boolean).join(" · ");
    parts.push(
      `## ${s.host}${s.path ?? ""} — ${s.title ?? ""}` + (meta ? ` (${meta})` : "") + "\n" +
      `_shared ${r.shared ?? 0} · redacted ${r.redacted ?? 0} · withheld ${r.withheld ?? 0} · handles ${r.handles ?? 0} · ${badges}_` +
      (r.notes?.length ? `\n_notes: ${r.notes.join("; ")}_` : "") +
      `\n\n${s.markdown}`,
    );
  }
  if ((result.sites ?? []).some((s) => `${s.markdown ?? ""}${s.title ?? ""}`.includes("{{pii:"))) {
    parts.push(
      "_Placeholders like {{pii:email_1}} stand for personal data. The same placeholder means the same value everywhere " +
      "in this read, so rows can be matched and counted by it. The real values stay on the user's machine; refer to them " +
      "by placeholder. Values the user named in the purpose appear as is._",
    );
  }
  if (result.merged) parts.push("## Merged brief\n" + result.merged);
  if (result.notes?.length) parts.unshift("_" + result.notes.join("; ") + "_");
  return parts.join("\n\n---\n\n") || "(no content)";
}
