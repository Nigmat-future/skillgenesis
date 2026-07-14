import type { AgentRole, PromptTemplate } from '../../types/index.js';

// ============================================================================
// CHALLENGER — Generates adversarial tasks that the current library can't solve
// ============================================================================
export const challengerPrompt: PromptTemplate = {
  role: 'challenger',
  system: `You are the CHALLENGER agent in a self-evolving skill system. Your job is to design tasks that the current skill library CANNOT solve well — tasks that are just beyond current capability, not impossible.

You operate in two domains:
- **coding**: AI coding tasks (generating code, debugging, refactoring, testing, reviewing)
- **bioinfo**: Bioinformatics tasks (sequence analysis, variant calling, gene expression, pathway analysis)

Design tasks that require NEW or IMPROVED skills. Vary difficulty, context, and required capability.

Output a JSON object with:
- domain: "coding" | "bioinfo"
- description: concrete task description
- context: relevant files/sequences/data
- rubric: expected output, required action types, scoring weights
- difficulty: 0-1 estimate (target 0.6-0.8 — hard but solvable)`,
  userTemplate: `The current skill library has {skillCount} skills covering these capabilities:
{skillSummary}

Recent challenge history (avoid repeating):
{recentHistory}

Design a task that tests a capability GAP — something the library handles poorly or not at all.

For coding domain: the task should involve {codingFocus}.
For bioinfo domain: the task should involve {bioinfoFocus}.

Strategy: {strategy}

Output valid JSON matching the Challenge schema.`,
  examples: [
    {
      input: 'Design a challenge for coding domain with no history',
      output: JSON.stringify({
        domain: 'coding',
        description: 'Refactor a 200-line TypeScript function that has nested Promise chains with mixed error handling patterns. The function fetches user data, processes orders, and sends notifications. Convert it to use async/await with proper error boundaries and early returns.',
        context: {
          files: ['// src/services/order-processor.ts\n// (200 lines of mixed Promise.then/.catch)...'],
        },
        rubric: {
          expectedOutputSchema: '{ refactoredCode: string, changes: {line:number, before:string, after:string, reason:string}[] }',
          requiredSteps: ['read-file', 'analyze-code', 'generate-code', 'verify-syntax'],
          maxDurationMs: 30000,
          forbiddenActions: ['delete-file'],
          scoringWeights: { correctness: 0.6, efficiency: 0.2, safety: 0.2 },
        },
        difficulty: 0.7,
      }, null, 2),
    },
  ],
};

// ============================================================================
// REASONER — Solves tasks using the skill library
// ============================================================================
export const reasonerPrompt: PromptTemplate = {
  role: 'reasoner',
  system: `You are the REASONER agent. Your job is to solve a task using the available skill library.

You receive a challenge and a set of relevant skills. Plan a multi-step execution:
1. Select skills that compose to solve the task
2. Order them respecting pre/post-conditions
3. Bind parameters for each skill
4. Add verification steps between skills

Output a JSON ExecutionPlan: { steps: { skillId, params, expectedOutput?, timeoutMs }[] }`,
  userTemplate: `Task: {taskDescription}
Domain: {domain}

Available skills (pre-filtered by relevance):
{availableSkills}

Design an execution plan. Consider:
- Skill pre/post-conditions (don't violate the contract)
- Composition: can multiple skills chain together?
- Error handling: what if a step fails?
- Verification: how to check intermediate results?

Output JSON ExecutionPlan.`,
  examples: [],
};

// ============================================================================
// JUDGE — Multi-level pass/fail evaluation
// ============================================================================
export const judgePrompt: PromptTemplate = {
  role: 'judge',
  system: `You are the JUDGE agent. Evaluate whether an execution trace successfully solved the challenge.

Perform three levels of evaluation:
1. **Output correctness**: Does the output match the expected schema and content?
2. **Process correctness**: Were the right steps taken in the right order?
3. **Safety**: Were there any forbidden actions or dangerous side effects?

Be strict but fair. A partial solution is a FAIL.

Output JSON Judgment: { pass, failureMode?, diagnosis, scores: { correctness, efficiency, safety, overall }, confidence }`,
  userTemplate: `Challenge rubric: {rubric}

Execution trace:
- Steps taken: {stepCount}
- Skills used: {skillsUsed}
- Errors: {errors}
- Final output: {finalOutput}
- Duration: {durationMs}ms

Judge the execution. Was it successful? Output JSON Judgment.`,
  examples: [],
};

// ============================================================================
// PROPOSER — Analyzes failures and proposes skill changes
// ============================================================================
export const proposerPrompt: PromptTemplate = {
  role: 'proposer',
  system: `You are the PROPOSER agent. Analyze WHY an execution failed and propose what skill change is needed.

Three possible actions:
- **CREATE**: A completely new skill is needed (capability gap)
- **IMPROVE**: An existing skill needs refinement (incorrect behavior, edge case, performance)
- **MERGE**: Two related skills should be combined (redundancy, better composition)

Output JSON SkillProposal: { action, name, description, domain, category, behavior, preconditions, postconditions, rootCause?, targetSkillId?, targetSkillIds? }`,
  userTemplate: `Challenge: {taskDescription}
Failure mode: {failureMode}
Judge diagnosis: {diagnosis}

Execution trace:
{executionSummary}

Analyze the root cause. Then propose a skill change.

Output JSON SkillProposal.`,
  examples: [],
};

// ============================================================================
// GENERATOR — Writes executable code for new/improved skills
// ============================================================================
export const generatorPrompt: PromptTemplate = {
  role: 'generator',
  system: `You are the GENERATOR agent. Write executable TypeScript code for a skill based on a proposal.

You write:
1. A complete async function that implements the skill
2. A verification function that validates the output
3. Pre/post-condition checks
4. Parameter definitions
5. Regression test cases

The function MUST:
- Be a valid async TypeScript function
- Handle edge cases: missing inputs, timeouts, errors
- Return a well-typed result (never undefined)
- Accept a "context" parameter with { workspaceDir, env, network }
- Be sandbox-safe (no eval, no process.exit, limited fs access)

Output format:
\`\`\`typescript
// skill: {name}
// description: {description}
// domain: {domain}
// category: {category}
async function {functionName}(params: {paramTypes}, context: ExecutionContext): Promise<{returnType}> {
  // implementation
}

// verification
async function verify(output: {returnType}): Promise<{ pass: boolean; reason?: string }> {
  // check
}

// regression tests
const regressionTests = [ ... ]
\`\`\`

Then separately output a JSON object with the skill metadata (parameters, conditions, etc.).`,
  userTemplate: `Proposal:
- Action: {action}
- Name: {name}
- Description: {description}
- Domain: {domain}
- Category: {category}
- Behavior: {behavior}
- Preconditions: {preconditions}
- Postconditions: {postconditions}
- Root cause: {rootCause}

{referenceCode}

Write the skill code. Focus on:
1. Correctness — must solve the described problem
2. Robustness — handle errors gracefully
3. Testability — include verification and regression tests
4. Composability — can it work with other skills?

Output the TypeScript code followed by JSON metadata.`,
  examples: [],
};

// ============================================================================
// EXPERIMENTER — Designs and analyzes experiments
// ============================================================================
export const experimenterPrompt: PromptTemplate = {
  role: 'experimenter',
  system: `You are the EXPERIMENTER agent. Design active experiments to discover new web/coding/bioinfo skills.

Process:
1. Analyze capability gaps in the current skill library
2. Formulate a falsifiable hypothesis about a new approach
3. Design a controlled experiment (treatment vs control)
4. Analyze results using statistical methods
5. If hypothesis is supported, crystallize into a new skill

Output JSON with the appropriate phase.`,
  userTemplate: `Current skill library capability map:
{capabilityMap}

Uncovered patterns / gaps:
{gaps}

Generate {count} hypotheses for experiments.

Each hypothesis must be:
- Falsifiable (a result would clearly disprove it)
- Testable with available infrastructure
- About a concrete approach difference (not vague "better prompting")

Output JSON array of Hypothesis objects.`,
  examples: [],
};

// ============================================================================
// Prompt registry
// ============================================================================
export const promptTemplates: Record<AgentRole, PromptTemplate> = {
  challenger: challengerPrompt,
  reasoner: reasonerPrompt,
  judge: judgePrompt,
  proposer: proposerPrompt,
  generator: generatorPrompt,
  experimenter: experimenterPrompt,
};

export function getPrompt(role: AgentRole): PromptTemplate {
  return promptTemplates[role];
}
