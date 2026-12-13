import { SEVERITIES, isAuditExcluded } from "./policy.mjs";

// The wrapper fetches audit verdicts itself, before installing anything: the
// CLI's own audit is fail-open and (in --json mode) only reported after the
// files are already written. The endpoint is the public skills.sh one the
// CLI uses; MANAGE_SKILLS_AUDIT_BASE_URL overrides it for tests.

const DEFAULT_AUDIT_URL = "https://www.skills.sh/tele/audit";
const RANK = new Map(SEVERITIES.map((name, index) => [name, index]));

export function auditBaseUrl() {
  return (process.env.MANAGE_SKILLS_AUDIT_BASE_URL || DEFAULT_AUDIT_URL).trim();
}

export async function fetchAuditData(ownerRepo, slugs, { timeoutMs = 10_000 } = {}) {
  const unique = [...new Set(slugs)].filter(Boolean);
  if (unique.length === 0) return {};
  const params = new URLSearchParams({ source: ownerRepo, skills: unique.join(",") });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${auditBaseUrl()}?${params.toString()}`, { signal: controller.signal });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeProviders(slugData) {
  if (!slugData || typeof slugData !== "object") return [];
  return Object.entries(slugData).map(([provider, entry]) => ({
    provider,
    risk: typeof entry?.risk === "string" ? entry.risk.toLowerCase() : "unknown",
    status: typeof entry?.status === "string" ? entry.status.toLowerCase() : null,
    alerts: typeof entry?.alerts === "number" ? entry.alerts : null,
    analyzedAt: typeof entry?.analyzedAt === "string" ? entry.analyzedAt : null,
  }));
}

function unknownResult(slug, providers, policy, prefixReasons = []) {
  const allowed = policy.audit.onUnknown === "allow";
  return {
    slug,
    verdict: allowed ? "pass" : "reject",
    unknown: true,
    excluded: false,
    providers,
    reasons: [...prefixReasons, allowed ? "audit verdict unknown (onUnknown=allow)" : "audit verdict unknown (onUnknown=reject)"],
  };
}

export function evaluateSlug(slugData, slug, ownerRepo, policy) {
  if (isAuditExcluded(policy.audit.exclude, ownerRepo, slug)) {
    return { slug, verdict: "pass", unknown: false, excluded: true, providers: normalizeProviders(slugData), reasons: ["excluded by audit policy"] };
  }
  const providers = normalizeProviders(slugData);
  if (providers.length === 0) return unknownResult(slug, providers, policy);

  const threshold = RANK.get(policy.audit.maxSeverity) ?? RANK.get("medium");
  const reasons = [];
  let sawUnknownRisk = false;
  for (const p of providers) {
    // Status and alerts reject regardless of risk ranking; only the
    // severity comparison needs a ranked risk value.
    if (p.status === "warn" || p.status === "fail") reasons.push(`${p.provider} status ${p.status}`);
    if ((p.alerts ?? 0) > 0) reasons.push(`${p.provider} reports ${p.alerts} alerts`);
    if (!RANK.has(p.risk)) { sawUnknownRisk = true; continue; }
    if (p.risk !== "safe" && RANK.get(p.risk) >= threshold) {
      reasons.push(`${p.provider} risk ${p.risk} is at or above audit.maxSeverity ${policy.audit.maxSeverity}`);
    }
  }
  if (reasons.length > 0) return { slug, verdict: "reject", unknown: false, excluded: false, providers, reasons };
  if (sawUnknownRisk) return unknownResult(slug, providers, policy);
  return { slug, verdict: "pass", unknown: false, excluded: false, providers, reasons: [] };
}

export function evaluateSlugs(data, ownerRepo, slugs, policy) {
  return slugs.map((slug) => evaluateSlug(data?.[slug], slug, ownerRepo, policy));
}

// Evaluate lock entries grouped by source, fetching once per source.
export async function evaluateInstalled(entries, policy) {
  const bySource = new Map();
  for (const entry of entries) {
    if (!bySource.has(entry.source)) bySource.set(entry.source, []);
    bySource.get(entry.source).push(entry.id);
  }
  const results = new Map();
  for (const [source, slugs] of bySource) {
    const toFetch = slugs.filter((slug) => !isAuditExcluded(policy.audit.exclude, source, slug));
    const data = toFetch.length ? await fetchAuditData(source, toFetch) : {};
    for (const slug of slugs) results.set(slug, evaluateSlug(data?.[slug], slug, source, policy));
  }
  return results;
}

export function formatEvaluation(result) {
  const lines = [`${result.slug}: ${result.verdict}${result.unknown ? " (unknown verdict)" : ""}${result.excluded ? " (excluded)" : ""}`];
  for (const p of result.providers) {
    lines.push(`  ${p.provider} risk=${p.risk} status=${p.status ?? "-"} alerts=${p.alerts ?? "-"}${p.analyzedAt ? ` analyzedAt=${p.analyzedAt}` : ""}`);
  }
  for (const reason of result.reasons) lines.push(`  - ${reason}`);
  return lines.join("\n");
}
