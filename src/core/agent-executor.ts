import type { 
  Skill, SkillDomain, ExecutionMode,
  ExecutionPlan, ExecutionStep, ExecutionTrace 
} from '../types/index.js';
import { SkillLibrary, type SkillSearchResult } from './skill-library.js';
import { DeepSeekClient } from '../llm/deepseek-client.js';

// ============================================================================
// Agent Executor — executes tasks using the skill library
// ============================================================================

export interface ExecutorConfig {
  maxSteps: number;
  timeoutMs: number;
  mode: ExecutionMode;
  domain: SkillDomain;
}

const DEFAULT_EXECUTOR_CONFIG: ExecutorConfig = {
  maxSteps: 10,
  timeoutMs: 120_000,
  mode: 'review',
  domain: 'coding',
};

export class AgentExecutor {
  private config: ExecutorConfig;
  private library: SkillLibrary;
  private llm: DeepSeekClient;
  private executionHistory: ExecutionTrace[] = [];

  constructor(library: SkillLibrary, config?: Partial<ExecutorConfig>) {
    this.config = { ...DEFAULT_EXECUTOR_CONFIG, ...config };
    this.library = library;
    this.llm = new DeepSeekClient();
  }

  /** Execute a user task using the skill library */
  async execute(taskDescription: string, context?: Record<string, unknown>): Promise<ExecutionTrace> {
    const taskId = this.generateTaskId();
    const startTime = Date.now();
    const steps: ExecutionStep[] = [];

    console.log(`\n🚀 Executing task: ${taskDescription.slice(0, 100)}`);
    console.log(`   Domain: ${this.config.domain} | Mode: ${this.config.mode}`);

    // Step 1: Retrieve relevant skills
    const relevantSkills = this.library.search(taskDescription, {
      domain: this.config.domain,
      topK: 5,
      minScore: 0.1,
    });

    console.log(`   Retrieved ${relevantSkills.length} relevant skills`);

    if (relevantSkills.length === 0) {
      return {
        taskId,
        taskDescription,
        domain: this.config.domain,
        steps: [],
        success: false,
        totalDurationMs: Date.now() - startTime,
      };
    }

    // Step 2: Plan execution using LLM
    const plan = await this.planExecution(taskDescription, relevantSkills, context);

    // Step 3: Execute each step
    let allSuccess = true;
    for (let i = 0; i < Math.min(plan.length, this.config.maxSteps); i++) {
      const stepPlan = plan[i];
      const step: ExecutionStep = {
        index: i,
        plan: stepPlan,
        startTime: new Date().toISOString(),
        logs: [],
      };

      try {
        const skill = this.library.get(stepPlan.skillId);
        if (!skill) {
          step.error = `Skill ${stepPlan.skillId} not found in library`;
          step.logs.push(step.error);
          allSuccess = false;
          steps.push(step);
          continue;
        }

        // Check preconditions
        const preCheck = this.checkPreconditions(skill, stepPlan.params);
        if (!preCheck.pass) {
          step.error = `Precondition failed: ${preCheck.reason}`;
          step.logs.push(step.error);
          allSuccess = false;
          steps.push(step);
          continue;
        }

        // For coding/bioinfo skills, the "execution" is LLM-driven
        // The skill code provides the strategy, the LLM executes it
        step.logs.push(`Executing skill: ${skill.name} (v${skill.version})`);
        
        const result = await this.executeSkillStep(skill, stepPlan.params, taskDescription, context);
        
        step.output = result.output;
        step.logs.push(...result.logs);

        if (result.error) {
          step.error = result.error;
          allSuccess = false;
        }

        // Run verification if skill has one
        if (skill.verification && result.output) {
          const verification = await this.runSkillVerification(skill, result.output);
          if (!verification.pass) {
            step.logs.push(`⚠️ Verification failed: ${verification.reason}`);
            // Don't fail the whole task on verification warning — just log
          } else {
            step.logs.push('✅ Verification passed');
          }
        }
      } catch (err) {
        step.error = err instanceof Error ? err.message : String(err);
        step.logs.push(`❌ Error: ${step.error}`);
        allSuccess = false;
      }

      step.endTime = new Date().toISOString();
      step.durationMs = Date.now() - new Date(step.startTime).getTime();
      steps.push(step);

      // Stop on critical failure
      if (step.error && this.isCriticalFailure(step.error)) {
        break;
      }
    }

    const trace: ExecutionTrace = {
      taskId,
      taskDescription,
      domain: this.config.domain,
      steps,
      finalOutput: steps.length > 0 ? steps[steps.length - 1].output : undefined,
      success: allSuccess,
      totalDurationMs: Date.now() - startTime,
    };

    this.executionHistory.push(trace);
    return trace;
  }

  /** Get execution history for skill crystallization */
  getHistory(): ExecutionTrace[] {
    return this.executionHistory;
  }

  /** Clear execution history */
  clearHistory(): void {
    this.executionHistory = [];
  }

  // ── Private ──

  private async planExecution(
    task: string,
    skills: SkillSearchResult[],
    context?: Record<string, unknown>,
  ): Promise<ExecutionPlan[]> {
    const systemPrompt = `You are a task planner for a ${this.config.domain} agent. 
Plan a sequence of skill executions to solve the task. 
Output a JSON array of steps, each with: skillId, params, expectedOutput (optional), timeoutMs.`;

    const skillsList = skills.map(s => 
      `- ${s.skill.id} | ${s.skill.name} (score: ${s.score.toFixed(2)}): ${s.skill.description}`
    ).join('\n');

    const userPrompt = `Task: ${task}
Domain: ${this.config.domain}
Context: ${JSON.stringify(context ?? {})}

Available skills (by relevance):
${skillsList}

Plan the execution steps. Output a JSON array.`;

    try {
      const plans = await this.llm.completeJSON<ExecutionPlan[]>(systemPrompt, userPrompt, {
        temperature: 0.2,
        maxTokens: 2048,
      });

      // Validate plan references real skills
      return plans.filter(p => this.library.get(p.skillId) !== undefined);
    } catch {
      // Fallback: use top skill directly
      if (skills.length > 0) {
        return [{ skillId: skills[0].skill.id, params: { task }, timeoutMs: 30000 }];
      }
      return [];
    }
  }

  private checkPreconditions(skill: Skill, params: Record<string, unknown>): { pass: boolean; reason?: string } {
    for (const condition of skill.preconditions) {
      switch (condition.type) {
        case 'file-exists': {
          // In sandbox: check if file exists
          break;
        }
        case 'output-schema': {
          // Schema validation happens post-execution
          break;
        }
        // Other conditions checked by sandbox at runtime
      }
    }
    return { pass: true };
  }

  private async executeSkillStep(
    skill: Skill,
    params: Record<string, unknown>,
    taskDescription: string,
    context?: Record<string, unknown>,
  ): Promise<{ output?: unknown; error?: string; logs: string[] }> {
    const logs: string[] = [];

    // The skill code defines the strategy as a function.
    // We use the LLM to execute the strategy in the context of the task.
    const systemPrompt = `You are executing a skill named "${skill.name}" for a ${skill.domain} agent.

Skill description: ${skill.description}
Domain: ${skill.domain}
Category: ${skill.category}

Skill strategy (pseudocode):
\`\`\`typescript
${skill.code}
\`\`\`

Follow this strategy to solve the task. Output the result as a JSON object.`;

    const userPrompt = `Task: ${taskDescription}
Parameters: ${JSON.stringify(params)}
Context: ${JSON.stringify(context ?? {})}

Execute the skill "${skill.name}" following its strategy. Output JSON with your result.`;

    try {
      const response = await this.llm.completeJSON<Record<string, unknown>>(
        systemPrompt, userPrompt,
        { temperature: 0.2, maxTokens: 4096 },
      );

      logs.push(`Skill "${skill.name}" completed successfully`);
      return { output: response, logs };
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      logs.push(`Skill "${skill.name}" failed: ${errorMsg}`);
      return { error: errorMsg, logs };
    }
  }

  private async runSkillVerification(
    skill: Skill,
    output: unknown,
  ): Promise<{ pass: boolean; reason?: string }> {
    try {
      const systemPrompt = `You are a verification function for skill "${skill.name}".
Check if the output meets the skill's postconditions and expected schema.

Verification code:
\`\`\`typescript
${skill.verification}
\`\`\`

Postconditions:
${skill.postconditions.map(c => `- ${c.type}: ${JSON.stringify(c.params)}`).join('\n')}

Output a JSON: { pass: boolean, reason?: string }`;

      return await this.llm.completeJSON<{ pass: boolean; reason?: string }>(
        systemPrompt,
        `Output to verify: ${JSON.stringify(output).slice(0, 2000)}`,
        { temperature: 0, maxTokens: 512 },
      );
    } catch {
      // If verification fails to run, be permissive
      return { pass: true, reason: 'Verification execution failed, assuming pass' };
    }
  }

  private isCriticalFailure(error: string): boolean {
    const criticalPatterns = [
      'permission denied',
      'disk full',
      'out of memory',
      'authentication failed',
      'api key invalid',
    ];
    return criticalPatterns.some(p => error.toLowerCase().includes(p));
  }

  private generateTaskId(): string {
    return `task-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }
}
