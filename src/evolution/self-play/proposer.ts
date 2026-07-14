import type { Challenge, ExecutionTrace, Judgment, SkillProposal } from '../../types/index.js';
import { DeepSeekClient } from '../../llm/deepseek-client.js';
import { SkillLibrary } from '../../core/skill-library.js';

export class ProposerAgent {
  private llm: DeepSeekClient;

  constructor() {
    this.llm = new DeepSeekClient();
  }

  /** Analyze a failure and propose a skill change */
  async analyzeFailure(
    challenge: Challenge,
    trace: ExecutionTrace,
    judgment: Judgment,
    library: SkillLibrary,
  ): Promise<SkillProposal> {
    const executionSummary = trace.steps.map(s => ({
      skillId: s.plan.skillId,
      skillName: library.get(s.plan.skillId)?.name ?? 'unknown',
      success: !s.error,
      error: s.error,
      outputPreview: s.output ? JSON.stringify(s.output).slice(0, 200) : undefined,
    }));

    const systemPrompt = `You are a SKILL PROPOSER agent. Analyze why an execution failed and propose a skill change.

Three actions:
- CREATE: A new skill is needed (capability gap in the library)
- IMPROVE: An existing skill needs refinement (wrong behavior, missing edge case, poor performance)
- MERGE: Two related skills should be combined to reduce redundancy

Output JSON SkillProposal: { action, name, description, domain, category, behavior, preconditions, postconditions, rootCause, targetSkillId?, targetSkillIds? }`;

    const userPrompt = `Task: ${challenge.description}
Domain: ${challenge.domain}
Failure mode: ${judgment.failureMode}
Diagnosis: ${judgment.diagnosis}

Execution summary:
${JSON.stringify(executionSummary, null, 2).slice(0, 1500)}

Available skill categories for ${challenge.domain}:
${challenge.domain === 'coding' 
  ? 'code-generation, debugging, refactoring, test-generation, code-review, documentation, dependency-analysis, file-operation, shell-execution, data-transform'
  : 'sequence-analysis, variant-annotation, gene-expression, pathway-enrichment, structure-prediction, genomic-data-fetch, file-operation, http-request, data-transform'}

Propose ONE skill change. Output JSON SkillProposal.`;

    const proposal = await this.llm.completeJSON<SkillProposal>(systemPrompt, userPrompt, {
      temperature: 0.4,
      maxTokens: 2048,
    });

    return {
      action: proposal.action || 'CREATE',
      name: proposal.name || `skill-${Date.now()}`,
      description: proposal.description || 'Auto-generated skill',
      domain: challenge.domain,
      category: proposal.category || (challenge.domain === 'coding' ? 'code-generation' : 'sequence-analysis'),
      behavior: proposal.behavior || proposal.description || 'No behavior specified',
      preconditions: proposal.preconditions || [],
      postconditions: proposal.postconditions || [],
      rootCause: proposal.rootCause || judgment.diagnosis,
      targetSkillId: proposal.targetSkillId,
      targetSkillIds: proposal.targetSkillIds,
    };
  }
}
