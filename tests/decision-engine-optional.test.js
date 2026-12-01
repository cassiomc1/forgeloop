import { removeTempTree } from "./helpers/rm-safe.js";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { runContractCreate } from "../src/commands/contract-create.js";
import { runDecisionStatus } from "../src/commands/decision-status.js";
import { runDiscover } from "../src/commands/discover.js";
import { runModelRoute } from "../src/commands/model-route.js";
import { runRoute } from "../src/commands/route.js";
import { runTaskCreate } from "../src/commands/task-create.js";
import { createConfig, writeConfig } from "../src/core/config.js";
import { DECISION_DEFAULT_POLICY } from "../src/core/decision/constants.js";
import { decisionPolicyFingerprint, normalizeDecisionPolicy } from "../src/core/decision/policy.js";
import { clearTestSemanticProvider, getTestSemanticProvider, installTestSemanticProvider } from "../src/core/decision/test-provider.js";
import { readEvents } from "../src/core/events.js";
import { getPackageRoot } from "../src/core/templates.js";

const packageRoot = getPackageRoot();

async function withoutEngine(optional, run) {
  const target = await mkdtemp(path.join(os.tmpdir(), "forgeloop-jev-optional-"));
  const priorCredential = process.env.TYPESAFE_API_KEY;
  const priorProvider = getTestSemanticProvider();
  clearTestSemanticProvider();
  delete process.env.TYPESAFE_API_KEY;
  try {
    await writeFile(path.join(target, "README.md"), "fixture\n");
    if (optional) {
      await writeConfig(target, createConfig({ decisionEngine: { ...DECISION_DEFAULT_POLICY, required: false } }), packageRoot);
    }
    await runTaskCreate({ target, packageRoot, taskId: "optional-task", preset: "feature", claims: ["README.md"] });
    await runDiscover({ target, packageRoot, taskId: "optional-task" });
    await run(target);
  } finally {
    if (priorCredential === undefined) delete process.env.TYPESAFE_API_KEY;
    else process.env.TYPESAFE_API_KEY = priorCredential;
    if (priorProvider) installTestSemanticProvider(priorProvider);
    await removeTempTree(target);
  }
}

test("decision policy stays required by default and accepts an explicit opt-out", () => {
  assert.equal(normalizeDecisionPolicy().required, true);
  assert.equal(normalizeDecisionPolicy({ required: false }).required, false);
  // The default fingerprint must not move, so cached decisions stay fresh.
  assert.equal(decisionPolicyFingerprint(DECISION_DEFAULT_POLICY), decisionPolicyFingerprint({}));
  assert.notEqual(decisionPolicyFingerprint({ required: false }), decisionPolicyFingerprint({}));
  assert.throws(() => normalizeDecisionPolicy({ required: "no" }), (error) => error.code === "E_DECISION_POLICY_INVALID");
});

test("without an opt-out, contract creation still fails closed when no key is set", async () => {
  await withoutEngine(false, async (target) => {
    await assert.rejects(
      () => runContractCreate({ target, packageRoot, taskId: "optional-task", preset: "feature" }),
      (error) => error.code === "E_DECISION_ENGINE_AUTH_REQUIRED",
    );
  });
});

test("with required=false and no key, contract and route use deterministic results", async () => {
  await withoutEngine(true, async (target) => {
    await runContractCreate({ target, packageRoot, taskId: "optional-task", preset: "feature" });
    const route = await runRoute({ target, packageRoot, taskId: "optional-task", workType: "code", surfaces: ["config"] });
    assert.ok(route.guides.length > 0);
    assert.ok(!route.executionProfile.reasons.includes("PROFILE_ESCALATED_BY_JEV"));
    const events = await readEvents(target, packageRoot, { taskId: "optional-task" });
    assert.equal(events.filter((event) => event.event === "SEMANTIC_DECISION_RECORDED").length, 0);

    const modelRoute = await runModelRoute({ target, packageRoot, taskId: "optional-task", workType: "code" });
    assert.ok(modelRoute);

    const status = await runDecisionStatus({ target, packageRoot });
    assert.equal(status.required, false);
    assert.equal(status.status, "skipped");
  });
});
