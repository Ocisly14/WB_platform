import { runTriggerEval } from "./evals/trigger.ts";
import { runInvariantsEval } from "./evals/invariants.ts";
import { runComplexStrategyEval } from "./evals/complexStrategy.ts";
import { renderReport } from "./lib/report.ts";

async function main(): Promise<void> {
  const results = [runTriggerEval(), runInvariantsEval(), await runComplexStrategyEval()];
  const { text, exitCode } = renderReport(results);
  console.log("\n=== Trading Agent Eval Suite (deterministic) ===\n");
  console.log(text);
  process.exit(exitCode);
}

await main();
