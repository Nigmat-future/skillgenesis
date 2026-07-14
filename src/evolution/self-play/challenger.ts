import type { Challenge, Rubric, SkillDomain } from '../../types/index.js';
import { DeepSeekClient } from '../../llm/deepseek-client.js';
import { SkillLibrary } from '../../core/skill-library.js';

export class ChallengerAgent {
  private llm: DeepSeekClient;

  constructor() {
    this.llm = new DeepSeekClient();
  }

  /** Generate a challenge targeting capability gaps */
  async generateChallenge(
    library: SkillLibrary,
    domain: SkillDomain,
    history: { recentFailures: (challenge: Challenge, reason: string) => Challenge[]; recentSuccesses: (challenge: Challenge) => Challenge[] },
    strategy?: string,
  ): Promise<Challenge> {
    const skillCount = library.size;
    const skillSummary = library.summarize(domain);
    const recentFailureChallenges = history.recentFailures 
      ? history.recentFailures({} as Challenge, '') 
      : [];
    const recentFailures = recentFailureChallenges.length > 0
      ? recentFailureChallenges.map(c => c.description).join('; ')
      : 'None yet';

    // Choose strategy
    const strategies = ['mutation', 'composition', 'adversarial', 'exploration'];
    const chosenStrategy = strategy ?? strategies[Math.floor(Math.random() * strategies.length)];

    const systemPrompt = `You are the CHALLENGER agent in a self-evolving skill system for ${domain} agents.
Your job: design tasks the current skill library CANNOT solve well — just beyond capability, not impossible.

Output a JSON Challenge object: { domain, description, context, rubric, difficulty }`;

    const userPrompt = `Current skill library has ${skillCount} skills:
${skillSummary}

Strategy: ${chosenStrategy}
${chosenStrategy === 'mutation' ? 'Take a known capability and modify it slightly to create a variant task.' : ''}
${chosenStrategy === 'composition' ? 'Combine multiple skills into a complex task requiring orchestration.' : ''}
${chosenStrategy === 'adversarial' ? 'Target a known weak point in the library — edge cases, error handling, unusual inputs.' : ''}
${chosenStrategy === 'exploration' ? 'Explore a completely uncovered area of the domain.' : ''}

Design ONE challenge. For domain=${domain}:
${domain === 'coding' ? 'Focus on code generation, debugging, refactoring, testing, or code review tasks.' : ''}
${domain === 'bioinfo' ? 'Focus on sequence analysis, variant annotation, gene expression, pathway enrichment, or structure prediction tasks.' : ''}

Output valid JSON matching the Challenge schema.`;

    const challenge = await this.llm.completeJSON<Challenge>(systemPrompt, userPrompt, {
      temperature: 0.7,
      maxTokens: 2048,
    });

    // Enrich with defaults
    return {
      id: `challenge-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      domain,
      description: challenge.description || 'Analyze and solve the given task',
      context: challenge.context || {},
      rubric: {
        expectedOutputSchema: challenge.rubric?.expectedOutputSchema || 'object',
        requiredSteps: challenge.rubric?.requiredSteps || ['analyze', 'execute'],
        maxDurationMs: challenge.rubric?.maxDurationMs || 60000,
        forbiddenActions: challenge.rubric?.forbiddenActions || [],
        scoringWeights: challenge.rubric?.scoringWeights || { correctness: 0.7, efficiency: 0.15, safety: 0.15 },
      },
      difficulty: challenge.difficulty ?? 0.6,
      generatedBy: 'challenger',
    };
  }
}
