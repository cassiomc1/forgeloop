import { readConfig } from "../core/config.js";
import { DECISION_DEFAULT_POLICY, DECISION_ENGINE_ID, PINNED_JEV_MODEL } from "../core/decision/constants.js";
import { normalizeDecisionPolicy } from "../core/decision/policy.js";
import { createTypesafeEngine } from "../adapters/typesafe/engine.js";
import { hasTypesafeCredentials } from "../adapters/typesafe/client.js";

export async function runDecisionStatus({ target, packageRoot, health = false } = {}) {
  let policy = DECISION_DEFAULT_POLICY;
  try {
    const config = await readConfig(target, packageRoot);
    policy = normalizeDecisionPolicy(config.decisionEngine ?? DECISION_DEFAULT_POLICY);
  } catch (error) {
    if (error.code !== "ARTIFACT_MISSING") throw error;
  }
  const credentials = hasTypesafeCredentials() ? "configured" : "missing";
  // "skipped": the project opted out and no key is set, so decisions with a
  // deterministic fallback are not requested.
  const status = credentials === "configured" ? "configured" : (policy.required === false ? "skipped" : "missing");
  const result = { required: policy.required, engine: DECISION_ENGINE_ID, model: PINNED_JEV_MODEL, credentials, status };
  if (health && (credentials === "configured" || policy.required)) result.health = await createTypesafeEngine({ policy }).health();
  return result;
}

export function formatDecisionStatusResult(result) {
  return `${JSON.stringify(result, null, 2)}\n`;
}
