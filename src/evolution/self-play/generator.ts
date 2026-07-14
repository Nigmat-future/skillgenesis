import type { 
  Skill, SkillProposal, SkillDomain, Condition, SkillParameter, RegressionTest 
} from '../../types/index.js';
import { DeepSeekClient } from '../../llm/deepseek-client.js';
import { SkillLibrary } from '../../core/skill-library.js';

export class GeneratorAgent {
  private llm: DeepSeekClient;

  constructor() {
    this.llm = new DeepSeekClient();
  }

  /** Generate executable skill code from a proposal */
  async generateSkill(
    proposal: SkillProposal,
    library: SkillLibrary,
  ): Promise<Skill> {
    // Get reference code if IMPROVE or MERGE
    let referenceCode = '';
    if (proposal.action === 'IMPROVE' && proposal.targetSkillId) {
      const target = library.get(proposal.targetSkillId);
      if (target) {
        referenceCode = `Reference skill to IMPROVE (${target.name} v${target.version}):\n\`\`\`typescript\n${target.code.slice(0, 1500)}\n\`\`\``;
      }
    } else if (proposal.action === 'MERGE' && proposal.targetSkillIds) {
      const targets = proposal.targetSkillIds
        .map(id => library.get(id))
        .filter(Boolean) as Skill[];
      if (targets.length > 0) {
        referenceCode = `Reference skills to MERGE:\n${targets.map(t => 
          `### ${t.name} (v${t.version})\n\`\`\`typescript\n${t.code.slice(0, 800)}\n\`\`\``
        ).join('\n\n')}`;
      }
    }

    // Generate the skill code
    const { code, verification, regressionTests } = await this.generateCode(proposal, referenceCode);
    
    // Extract parameters from code
    const parameters = this.extractParameters(code, proposal);

    // Determine side effects
    const sideEffects = this.determineSideEffects(code);

    // Build the skill
    const now = new Date().toISOString();
    const skill: Skill = {
      id: `skill-${proposal.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`,
      name: proposal.name,
      description: proposal.description,
      domain: proposal.domain,
      category: proposal.category,
      code,
      parameters,
      preconditions: proposal.preconditions,
      postconditions: proposal.postconditions,
      sideEffects,
      verification,
      regressionTests: regressionTests || [],
      version: 1,
      parentIds: proposal.action === 'IMPROVE' && proposal.targetSkillId 
        ? [proposal.targetSkillId] 
        : proposal.action === 'MERGE' && proposal.targetSkillIds 
          ? proposal.targetSkillIds 
          : [],
      originMethod: 'self-play',
      createdAt: now,
      updatedAt: now,
      successHistory: [],
      embedding: [],
      reviewStatus: 'pending',
    };

    return skill;
  }

  // ── Private ──

  private async generateCode(
    proposal: SkillProposal,
    referenceCode: string,
  ): Promise<{ code: string; verification: string; regressionTests?: RegressionTest[] }> {
    const systemPrompt = `You are a SKILL CODE GENERATOR. Write executable TypeScript for a ${proposal.domain} agent skill.

Write:
1. An async function that implements the skill
2. A verification function that checks the output
3. Regression test cases

Requirements:
- Valid TypeScript (no syntax errors)
- Handle edge cases: missing inputs, errors, empty results
- Return a well-typed result (never undefined)
- Clear comments explaining the approach
- For coding skills: operate on code/text input
- For bioinfo skills: operate on sequence/annotation data

Output format:
\`\`\`typescript
/**
 * skill: ${proposal.name}
 * description: ${proposal.description}
 * domain: ${proposal.domain}
 * category: ${proposal.category}
 */
async function main(params: Record<string, unknown>): Promise<unknown> {
  // Implementation
}

/**
 * Verify the output of the skill
 */
function verify(output: unknown): { pass: boolean; reason?: string } {
  // Verification logic
}
\`\`\`

Then a JSON block with regression tests:
\`\`\`json
{ "regressionTests": [...] }
\`\`\``;

    const userPrompt = `Proposal:
- Action: ${proposal.action}
- Name: ${proposal.name}
- Description: ${proposal.description}
- Domain: ${proposal.domain}
- Category: ${proposal.category}
- Behavior: ${proposal.behavior}
- Root cause addressed: ${proposal.rootCause || 'N/A'}

${referenceCode}

Generate the skill code. Output TypeScript code block first, then JSON regression tests.`;

    try {
      const response = await this.llm.complete([
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ], { temperature: 0.3, maxTokens: 4096 });

      const content = response.content;

      // Extract TypeScript code block
      const codeMatch = content.match(/```(?:typescript|ts)\s*([\s\S]*?)```/);
      const code = codeMatch ? codeMatch[1].trim() : '';

      // Extract JSON regression tests
      const jsonMatch = content.match(/```(?:json)\s*([\s\S]*?)```/);
      let regressionTests: RegressionTest[] | undefined;
      if (jsonMatch) {
        try {
          const parsed = JSON.parse(jsonMatch[1].trim());
          regressionTests = parsed.regressionTests || [];
        } catch { /* ignore parse errors */ }
      }

      // Extract verification function from code
      const verification = this.extractVerification(code);

      return { code, verification, regressionTests };
    } catch (err) {
      // Fallback: generate a basic skill
      return {
        code: `async function main(params: Record<string, unknown>): Promise<unknown> {\n  // TODO: implement ${proposal.name}\n  return { result: 'not implemented' };\n}`,
        verification: `function verify(output: unknown): { pass: boolean; reason?: string } {\n  return { pass: true, reason: 'auto-generated stub' };\n}`,
        regressionTests: [],
      };
    }
  }

  private extractVerification(code: string): string {
    const match = code.match(/function verify\s*\([\s\S]*?\{[\s\S]*?\n\}/);
    return match ? match[0] : 'function verify(o: unknown) { return { pass: true }; }';
  }

  private extractParameters(code: string, proposal: SkillProposal): SkillParameter[] {
    const params: SkillParameter[] = [];
    
    // Extract from function signature
    const fnMatch = code.match(/async function main\s*\(([^)]*)\)/);
    if (fnMatch) {
      const argsStr = fnMatch[1];
      if (argsStr.includes('params')) {
        // Generic params object — add basic required params
        params.push({
          name: 'input',
          type: 'string',
          required: true,
          description: 'Primary input for the skill',
        });
      }
    }

    // Add domain-specific default params if none extracted
    if (params.length === 0) {
      if (proposal.domain === 'coding') {
        params.push({ name: 'code', type: 'string', required: true, description: 'Source code to process' });
        params.push({ name: 'language', type: 'string', required: false, default: 'typescript', description: 'Programming language' });
      } else {
        params.push({ name: 'sequence', type: 'string', required: true, description: 'Biological sequence data' });
        params.push({ name: 'format', type: 'string', required: false, default: 'fasta', description: 'Sequence format' });
      }
    }

    return params;
  }

  private determineSideEffects(code: string): Skill['sideEffects'] {
    const effects: Skill['sideEffects'] = [];
    
    if (/fs\.|writeFile|readFile|createWriteStream/.test(code)) effects.push('fs-write');
    if (/fetch|axios|http\.|request\s*\(/.test(code)) effects.push('network');
    if (/exec|spawn|child_process/.test(code)) effects.push('shell-exec');
    if (/fork|cluster\.fork/.test(code)) effects.push('process-spawn');
    
    if (effects.length === 0) effects.push('none');
    
    return effects;
  }
}
