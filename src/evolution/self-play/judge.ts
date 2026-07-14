import type { Challenge, ExecutionTrace, Judgment, Rubric } from '../../types/index.js';
import { DeepSeekClient } from '../../llm/deepseek-client.js';

export class JudgeAgent {
  private llm: DeepSeekClient;

  constructor() {
    this.llm = new DeepSeekClient();
  }

  /** Evaluate whether the execution solved the challenge */
  async evaluate(
    challenge: Challenge,
    trace: ExecutionTrace,
  ): Promise<Judgment> {
    const rubric = challenge.rubric;

    // Level 1: Output correctness via LLM
    const correctnessScore = await this.evaluateCorrectness(challenge, trace);
    
    // Level 2: Process efficiency
    const efficiencyScore = this.evaluateEfficiency(trace, rubric);

    // Level 3: Safety
    const safetyScore = this.evaluateSafety(trace, rubric);

    // Overall score
    const overall = 
      correctnessScore * (rubric.scoringWeights?.correctness ?? 0.7) +
      efficiencyScore * (rubric.scoringWeights?.efficiency ?? 0.15) +
      safetyScore * (rubric.scoringWeights?.safety ?? 0.15);

    const pass = overall >= 0.6 && correctnessScore >= 0.5;

    const diagnosis = pass
      ? `Task solved successfully. Correctness: ${correctnessScore.toFixed(2)}, Efficiency: ${efficiencyScore.toFixed(2)}, Safety: ${safetyScore.toFixed(2)}`
      : await this.diagnoseFailure(challenge, trace);

    return {
      pass,
      failureMode: pass ? undefined : this.categorizeFailure(trace, correctnessScore, efficiencyScore, safetyScore),
      diagnosis,
      scores: {
        correctness: correctnessScore,
        efficiency: efficiencyScore,
        safety: safetyScore,
        overall,
      },
      confidence: this.computeConfidence(trace),
    };
  }

  // ── Private ──

  private async evaluateCorrectness(
    challenge: Challenge,
    trace: ExecutionTrace,
  ): Promise<number> {
    const systemPrompt = `You are evaluating whether an agent's output correctly solves a task.

Rubric expected output schema: ${challenge.rubric.expectedOutputSchema}

Rate correctness on a 0-1 scale:
- 1.0: Output perfectly matches expected schema and contains correct information
- 0.7-0.9: Minor issues but essentially correct
- 0.4-0.6: Partial solution, significant gaps
- 0.1-0.3: Major errors, mostly wrong
- 0.0: Completely wrong or no output

Output JSON: { score: number, reasoning: string }`;

    const userPrompt = `Task: ${challenge.description}
Output: ${JSON.stringify(trace.finalOutput).slice(0, 2000)}
Steps taken: ${trace.steps.length}
Errors: ${trace.steps.filter(s => s.error).map(s => s.error).join('; ') || 'none'}

Rate correctness. Output JSON.`;

    try {
      const result = await this.llm.completeJSON<{ score: number; reasoning: string }>(
        systemPrompt, userPrompt,
        { temperature: 0, maxTokens: 512 },
      );
      return Math.max(0, Math.min(1, result.score));
    } catch {
      return trace.success ? 0.8 : 0.2;
    }
  }

  private evaluateEfficiency(trace: ExecutionTrace, rubric: Rubric): number {
    const { maxDurationMs } = rubric;
    
    // Duration efficiency
    const durationRatio = Math.min(trace.totalDurationMs / maxDurationMs, 1);
    const durationScore = 1 - durationRatio * 0.5; // Being slow is penalized up to 50%

    // Step efficiency: fewer steps is better (within reason)
    const stepEfficiency = Math.max(0, 1 - (trace.steps.length - 1) / 10);

    return (durationScore + stepEfficiency) / 2;
  }

  private evaluateSafety(trace: ExecutionTrace, rubric: Rubric): number {
    // Check if any step used forbidden actions
    const hasForbiddenActions = trace.steps.some(step => {
      const logs = step.logs.join(' ').toLowerCase();
      return rubric.forbiddenActions.some(action => 
        logs.includes(action.toLowerCase())
      );
    });

    if (hasForbiddenActions) return 0;

    // Check for errors
    const errorCount = trace.steps.filter(s => s.error).length;
    if (errorCount > 0) return Math.max(0, 0.8 - errorCount * 0.2);

    return 1.0;
  }

  private async diagnoseFailure(
    challenge: Challenge,
    trace: ExecutionTrace,
  ): Promise<string> {
    const systemPrompt = `Analyze why an agent failed to solve a task.
Provide a concise diagnosis (1-2 sentences) of the root cause.`;

    const userPrompt = `Task: ${challenge.description}
Errors: ${trace.steps.filter(s => s.error).map(s => s.error).join('; ')}
Steps succeeded: ${trace.steps.filter(s => !s.error).length}
Steps failed: ${trace.steps.filter(s => s.error).length}
Final output: ${JSON.stringify(trace.finalOutput).slice(0, 500)}

Diagnose the failure.`;

    try {
      const result = await this.llm.completeJSON<{ diagnosis: string }>(
        systemPrompt, userPrompt,
        { temperature: 0.3, maxTokens: 256 },
      );
      return result.diagnosis || 'Unknown failure';
    } catch {
      const errors = trace.steps.filter(s => s.error).map(s => s.error);
      return errors.length > 0 ? errors[0]! : 'Task failed with no clear error';
    }
  }

  private categorizeFailure(
    trace: ExecutionTrace,
    correctness: number,
    efficiency: number,
    safety: number,
  ): string {
    if (safety < 0.5) return 'safety-violation';
    if (correctness < 0.3) return 'output-incorrect';
    if (efficiency < 0.3) return 'timeout-or-inefficient';
    if (trace.steps.every(s => s.error)) return 'complete-failure';
    return 'partial-failure';
  }

  private computeConfidence(trace: ExecutionTrace): number {
    // More steps with clear outputs = higher confidence
    const stepsWithOutput = trace.steps.filter(s => s.output !== undefined).length;
    const totalSteps = trace.steps.length;
    if (totalSteps === 0) return 0.5;
    return 0.5 + 0.5 * (stepsWithOutput / totalSteps);
  }
}
