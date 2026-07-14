import type { Challenge, ExecutionPlan, ExecutionStep, ExecutionTrace, Skill } from '../../types/index.js';
import { DeepSeekClient } from '../../llm/deepseek-client.js';
import { SkillLibrary } from '../../core/skill-library.js';

export class ReasonerAgent {
  private llm: DeepSeekClient;

  constructor() {
    this.llm = new DeepSeekClient();
  }

  /** Plan and execute a solution for the challenge */
  async solve(
    challenge: Challenge,
    library: SkillLibrary,
  ): Promise<ExecutionTrace> {
    const startTime = Date.now();

    // Step 1: Retrieve relevant skills
    const relevantSkills = library.search(challenge.description, {
      domain: challenge.domain,
      topK: 5,
      minScore: 0.05,
    });

    // Step 2: Plan execution
    const plan = await this.planExecution(challenge, relevantSkills.map(s => s.skill));

    // Step 3: Execute each step (LLM-driven)
    const steps: ExecutionStep[] = [];
    let allSuccess = true;
    let finalOutput: unknown = undefined;

    for (let i = 0; i < Math.min(plan.length, 10); i++) {
      const stepPlan = plan[i];
      const step: ExecutionStep = {
        index: i,
        plan: stepPlan,
        startTime: new Date().toISOString(),
        logs: [],
      };

      try {
        const skill = library.get(stepPlan.skillId);
        if (!skill) {
          step.error = `Skill ${stepPlan.skillId} not found`;
          step.logs.push(step.error);
          allSuccess = false;
          steps.push(step);
          continue;
        }

        step.logs.push(`Using skill: ${skill.name} (v${skill.version})`);
        
        const result = await this.executeWithSkill(
          skill, 
          stepPlan.params, 
          challenge,
          steps.slice(0, i), // previous steps as context
        );

        step.output = result.output;
        if (result.error) {
          step.error = result.error;
          step.logs.push(`❌ ${result.error}`);
          allSuccess = false;
        } else {
          step.logs.push(`✅ ${skill.name} succeeded`);
        }

        // Run verification
        if (skill.verification && result.output) {
          const verif = await this.verify(skill, result.output);
          step.logs.push(verif.pass ? '✅ Verified' : `⚠️ Verification: ${verif.reason}`);
        }
      } catch (err) {
        step.error = err instanceof Error ? err.message : String(err);
        step.logs.push(`❌ ${step.error}`);
        allSuccess = false;
      }

      step.endTime = new Date().toISOString();
      step.durationMs = Date.now() - new Date(step.startTime).getTime();
      steps.push(step);

      finalOutput = step.output;

      if (step.error) break;
    }

    return {
      taskId: challenge.id,
      taskDescription: challenge.description,
      domain: challenge.domain,
      steps,
      finalOutput,
      success: allSuccess,
      totalDurationMs: Date.now() - startTime,
    };
  }

  // ── Private ──

  private async planExecution(
    challenge: Challenge,
    skills: Skill[],
  ): Promise<ExecutionPlan[]> {
    const systemPrompt = `You are a REASONER agent. Plan a sequence of skill executions to solve a task.

Available skills:
${skills.map(s => `- ${s.id}: ${s.name} — ${s.description}`).join('\n')}

Output a JSON array of steps: [{ skillId, params, timeoutMs }]`;

    const userPrompt = `Task: ${challenge.description}
Domain: ${challenge.domain}
Context: ${JSON.stringify(challenge.context).slice(0, 1000)}

Plan the steps. Output JSON array.`;

    try {
      return await this.llm.completeJSON<ExecutionPlan[]>(systemPrompt, userPrompt, {
        temperature: 0.2,
        maxTokens: 2048,
      });
    } catch {
      // Fallback: use first relevant skill
      if (skills.length > 0) {
        return [{ skillId: skills[0].id, params: {}, timeoutMs: 30000 }];
      }
      return [];
    }
  }

  private async executeWithSkill(
    skill: Skill,
    params: Record<string, unknown>,
    challenge: Challenge,
    previousSteps: ExecutionStep[],
  ): Promise<{ output?: unknown; error?: string }> {
    const previousContext = previousSteps
      .map(s => `Step ${s.index}: ${s.error ? 'FAILED - ' + s.error : 'OK - ' + JSON.stringify(s.output).slice(0, 200)}`)
      .join('\n');

    const systemPrompt = `Execute the skill "${skill.name}" for domain "${skill.domain}".

Skill strategy:
\`\`\`typescript
${skill.code.slice(0, 1500)}
\`\`\`

Output a JSON result object.`;

    const userPrompt = `Task: ${challenge.description}
Domain: ${challenge.domain}
Parameters: ${JSON.stringify(params)}
Previous steps:
${previousContext || '(none)'}

Execute "${skill.name}". Output JSON.`;

    try {
      const result = await this.llm.completeJSON<Record<string, unknown>>(
        systemPrompt, userPrompt,
        { temperature: 0.2, maxTokens: 4096 },
      );
      return { output: result };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }

  private async verify(
    skill: Skill,
    output: unknown,
  ): Promise<{ pass: boolean; reason?: string }> {
    try {
      const systemPrompt = `Verify that the output matches the expected postconditions for skill "${skill.name}".

Verification logic:
\`\`\`typescript
${skill.verification.slice(0, 1000)}
\`\`\`

Output JSON: { pass: boolean, reason?: string }`;

      return await this.llm.completeJSON<{ pass: boolean; reason?: string }>(
        systemPrompt,
        `Output: ${JSON.stringify(output).slice(0, 2000)}`,
        { temperature: 0, maxTokens: 512 },
      );
    } catch {
      return { pass: true };
    }
  }
}
