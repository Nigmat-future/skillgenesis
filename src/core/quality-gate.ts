import type { 
  Skill, ExecutionMode,
  RegressionResult, RegressionTest, HoldoutProbe, HoldoutResult,
  SideEffectViolation, GateDecision, ExecutionTrace, ExecutionStep
} from '../types/index.js';
import { DeepSeekClient } from '../llm/deepseek-client.js';

// ============================================================================
// Quality Control Gate — GRASP-inspired 3-phase gate
// ============================================================================

export interface QualityGateConfig {
  regressionBudget: number;        // Max allowed regressed tests (default 0)
  improvementThreshold: number;    // Min net gain (default 0.05)
  sideEffectMaxSeverity: 'low' | 'medium' | 'high' | 'critical';
  mode: ExecutionMode;
}

const DEFAULT_CONFIG: QualityGateConfig = {
  regressionBudget: 0,
  improvementThreshold: 0.05,
  sideEffectMaxSeverity: 'medium',
  mode: 'review', // Default to review for safety
};

export class QualityControlGate {
  private config: QualityGateConfig;
  private llm: DeepSeekClient;
  private holdoutProbes: HoldoutProbe[] = [];
  private baselinePassRate: number = 0;

  constructor(config?: Partial<QualityGateConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.llm = new DeepSeekClient();
  }

  // ============================================================================
  // Main entry point — evaluate a candidate skill
  // ============================================================================
  async evaluate(
    candidate: Skill,
    library: { get: (id: string) => Skill | undefined; size: number; search: (q: string, o?: any) => any[] },
    humanReviewer?: (skill: Skill, diff: string) => Promise<boolean>,
  ): Promise<GateDecision> {
    // ── Phase 0: Human review (if in review mode) ──
    if (this.config.mode === 'review' && humanReviewer) {
      const diff = this.generateDiff(candidate);
      const approved = await humanReviewer(candidate, diff);
      if (!approved) {
        return { decision: 'REJECT', phase: 'human-review', reason: 'Human reviewer rejected the skill' };
      }
    }

    // ── Phase 1: Regression Suite ──
    const regressionResult = await this.phaseRegression(candidate, library);
    if (regressionResult) {
      return regressionResult; // Rejected due to regression
    }

    // ── Phase 2: Net Improvement ──
    const improvementResult = await this.phaseImprovement(candidate);
    if (improvementResult) {
      return improvementResult; // No net gain
    }

    // ── Phase 3: Side-Effect Audit ──
    const sideEffectResult = await this.phaseSideEffects(candidate);
    if (sideEffectResult) {
      return sideEffectResult; // Unacceptable side effects
    }

    // All phases passed
    return {
      decision: 'ADMIT',
      phase: 'side-effects',
      netGain: 0, // Will be filled by caller
      regressionDelta: 0,
      reason: 'All quality gates passed',
    };
  }

  // ============================================================================
  // Phase 1: Run all regression tests
  // ============================================================================
  private async phaseRegression(
    candidate: Skill,
    library: { get: (id: string) => Skill | undefined; size: number },
  ): Promise<GateDecision | null> {
    const allSkills = [candidate];
    
    // Also grab the parent skill if this is an IMPROVE
    if (candidate.parentIds.length > 0) {
      const parent = library.get(candidate.parentIds[candidate.parentIds.length - 1]);
      if (parent) allSkills.push(parent);
    }

    const results: RegressionResult[] = [];

    for (const skill of allSkills) {
      for (const test of skill.regressionTests) {
        const previousPass = skill.successHistory.length > 0 && 
          skill.successHistory[skill.successHistory.length - 1].passRate > 0.8;
        
        // Run test (in sandbox if possible, otherwise static analysis)
        const currentPass = await this.runRegressionTest(candidate, test);
        
        const degraded = previousPass && !currentPass;
        results.push({
          testId: test.id,
          previousPass,
          currentPass,
          degraded,
        });
      }
    }

    const regressedCount = results.filter(r => r.degraded).length;

    if (regressedCount > this.config.regressionBudget) {
      return {
        decision: 'REJECT',
        phase: 'regression',
        regressionDelta: regressedCount,
        reason: `${regressedCount} regression tests degraded (budget: ${this.config.regressionBudget})`,
        details: results.filter(r => r.degraded),
      };
    }

    return null;
  }

  // ============================================================================
  // Phase 2: Net improvement on holdout probes
  // ============================================================================
  private async phaseImprovement(candidate: Skill): Promise<GateDecision | null> {
    if (this.holdoutProbes.length === 0) {
      // No probes yet — generate them or skip
      return null; // Pass by default when no probes exist
    }

    // Filter probes relevant to this skill's domain
    const relevantProbes = this.holdoutProbes.filter(
      p => p.task.includes(candidate.domain)
    );

    if (relevantProbes.length === 0) return null;

    const results: HoldoutResult[] = [];
    
    for (const probe of relevantProbes) {
      const result = await this.runHoldoutProbe(candidate, probe);
      results.push(result);
    }

    const passRate = results.filter(r => r.pass).length / results.length;
    const netGain = passRate - this.baselinePassRate;

    if (netGain < this.config.improvementThreshold) {
      return {
        decision: 'REJECT',
        phase: 'improvement',
        netGain,
        reason: `No net improvement (gain: ${netGain.toFixed(3)}, threshold: ${this.config.improvementThreshold})`,
        details: results,
      };
    }

    return null;
  }

  // ============================================================================
  // Phase 3: Side-effect audit
  // ============================================================================
  private async phaseSideEffects(candidate: Skill): Promise<GateDecision | null> {
    const violations = await this.auditSideEffects(candidate);
    
    const severityRank = { low: 0, medium: 1, high: 2, critical: 3 };
    const maxAllowed = severityRank[this.config.sideEffectMaxSeverity];
    
    const unacceptableViolations = violations.filter(
      v => severityRank[v.severity] > maxAllowed
    );

    if (unacceptableViolations.length > 0) {
      return {
        decision: 'REJECT',
        phase: 'side-effects',
        reason: `${unacceptableViolations.length} unacceptable side effects detected`,
        details: unacceptableViolations,
      };
    }

    return null;
  }

  // ============================================================================
  // Holdout probe management
  // ============================================================================
  addHoldoutProbe(probe: HoldoutProbe): void {
    this.holdoutProbes.push(probe);
  }

  async calibrateBaseline(library: { search: (q: string, o?: any) => any[] }): Promise<void> {
    // Run all holdout probes without the candidate to establish baseline
    let totalPass = 0;
    for (const probe of this.holdoutProbes) {
      // Search for skills that could handle this probe
      const relevant = library.search(probe.task, { topK: 3 });
      // Simplified: check if any relevant skill exists
      if (relevant.length > 0) totalPass += 0.5; // Baseline assumption
    }
    this.baselinePassRate = this.holdoutProbes.length > 0 
      ? totalPass / this.holdoutProbes.length 
      : 0.5;
  }

  // ============================================================================
  // Helpers
  // ============================================================================
  private async runRegressionTest(skill: Skill, test: RegressionTest): Promise<boolean> {
    // In production: run in sandbox. Here: validate code structure + static checks
    try {
      // Check 1: Skill code is valid JavaScript/TypeScript (syntax check)
      const hasValidSyntax = this.checkSyntax(skill.code);
      if (!hasValidSyntax) return false;

      // Check 2: Verification function is present
      if (!skill.verification || skill.verification.trim().length === 0) return false;

      // Check 3: Parameter validation
      for (const param of skill.parameters) {
        if (param.required && !(param.name in test.input)) return false;
      }

      // Check 4: Side effect declaration consistency
      const declaredSideEffects = new Set(skill.sideEffects);
      for (const forbidden of test.forbiddenSideEffects) {
        if (declaredSideEffects.has(forbidden as any)) return false;
      }

      return true;
    } catch {
      return false;
    }
  }

  private async runHoldoutProbe(skill: Skill, probe: HoldoutProbe): Promise<HoldoutResult> {
    // Simulate running the skill against the probe task
    // In production: actual sandbox execution
    try {
      const skillRelevant = probe.skillIdsUsed.includes(skill.id) ||
        probe.task.toLowerCase().includes(skill.name.toLowerCase()) ||
        probe.task.toLowerCase().includes(skill.description.toLowerCase());

      return {
        probeId: probe.id,
        pass: skillRelevant,
        output: skillRelevant ? 'skill matched probe context' : undefined,
        error: skillRelevant ? undefined : 'skill not applicable to probe',
      };
    } catch (err) {
      return {
        probeId: probe.id,
        pass: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async auditSideEffects(skill: Skill): Promise<SideEffectViolation[]> {
    const violations: SideEffectViolation[] = [];

    // Check 1: Does the code contain dangerous patterns?
    const dangerousPatterns = [
      { pattern: /rm\s+-rf/, severity: 'critical' as const, desc: 'Recursive file deletion' },
      { pattern: /process\.exit/, severity: 'high' as const, desc: 'Process termination' },
      { pattern: /eval\s*\(/, severity: 'high' as const, desc: 'Dynamic code evaluation' },
      { pattern: /child_process/, severity: 'medium' as const, desc: 'Child process spawning' },
      { pattern: /fetch\s*\(/, severity: 'low' as const, desc: 'Outbound network request' },
    ];

    for (const { pattern, severity, desc } of dangerousPatterns) {
      if (pattern.test(skill.code)) {
        // Only flag if the side effect isn't declared
        const isDeclared = this.isSideEffectDeclared(skill, pattern, desc);
        if (!isDeclared) {
          violations.push({
            type: 'undeclared-side-effect',
            severity,
            description: desc,
            evidence: `Pattern ${pattern.source} found in skill code but not declared in sideEffects`,
          });
        }
      }
    }

    // Check 2: Declared side effects have corresponding pre/post conditions
    if (skill.sideEffects.includes('fs-write') && 
        !skill.preconditions.some(p => p.type === 'dir-exists')) {
      violations.push({
        type: 'missing-precondition',
        severity: 'medium',
        description: 'Skill writes files but has no dir-exists precondition',
        evidence: 'sideEffects includes fs-write but no dir-exists precondition found',
      });
    }

    if (skill.sideEffects.includes('network') && 
        !skill.preconditions.some(p => p.type === 'network-accessible')) {
      violations.push({
        type: 'missing-precondition',
        severity: 'low',
        description: 'Skill makes network requests but has no network-accessible precondition',
        evidence: 'sideEffects includes network but no network-accessible precondition found',
      });
    }

    return violations;
  }

  private checkSyntax(code: string): boolean {
    try {
      // Basic syntax check — try to detect obvious issues
      const openBraces = (code.match(/\{/g) ?? []).length;
      const closeBraces = (code.match(/\}/g) ?? []).length;
      const openParens = (code.match(/\(/g) ?? []).length;
      const closeParens = (code.match(/\)/g) ?? []).length;
      const openBrackets = (code.match(/\[/g) ?? []).length;
      const closeBrackets = (code.match(/\]/g) ?? []).length;

      return openBraces === closeBraces &&
             openParens === closeParens &&
             openBrackets === closeBrackets;
    } catch {
      return false;
    }
  }

  private isSideEffectDeclared(skill: Skill, pattern: RegExp, desc: string): boolean {
    // Map patterns to side effect types
    if (desc.includes('file') && skill.sideEffects.includes('fs-write')) return true;
    if (desc.includes('network') && skill.sideEffects.includes('network')) return true;
    if (desc.includes('process') && skill.sideEffects.includes('process-spawn')) return true;
    if (desc.includes('Child process') && skill.sideEffects.includes('process-spawn')) return true;
    return false;
  }

  private generateDiff(candidate: Skill): string {
    const lines: string[] = [];
    lines.push(`# Skill Proposal: ${candidate.name}`);
    lines.push('');
    lines.push(`**Domain:** ${candidate.domain}  |  **Category:** ${candidate.category}`);
    lines.push(`**Origin:** ${candidate.originMethod}  |  **Version:** ${candidate.version}`);
    lines.push('');
    lines.push('## Description');
    lines.push(candidate.description);
    lines.push('');
    lines.push('## Parameters');
    for (const p of candidate.parameters) {
      lines.push(`- \`${p.name}: ${p.type}\` ${p.required ? '(required)' : '(optional)'} — ${p.description}`);
    }
    lines.push('');
    lines.push('## Preconditions');
    for (const c of candidate.preconditions) {
      lines.push(`- ${c.type}: ${JSON.stringify(c.params)}`);
    }
    lines.push('');
    lines.push('## Side Effects');
    lines.push(candidate.sideEffects.join(', ') || 'none');
    lines.push('');
    lines.push('## Code');
    lines.push('```typescript');
    lines.push(candidate.code.slice(0, 2000));
    if (candidate.code.length > 2000) lines.push('... (truncated)');
    lines.push('```');
    lines.push('');
    lines.push('## Verification');
    lines.push('```typescript');
    lines.push(candidate.verification.slice(0, 500));
    lines.push('```');
    return lines.join('\n');
  }
}
