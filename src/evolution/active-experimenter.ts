import type { 
  Skill, SkillDomain, GapReport, Hypothesis, ExperimentDesign,
  ExperimentTestCase, TrialResult, StatisticalAnalysis, ExperimentResult,
  Condition
} from '../types/index.js';
import { SkillLibrary } from '../core/skill-library.js';
import { QualityControlGate } from '../core/quality-gate.js';
import { Sandbox } from '../core/sandbox.js';
import { DeepSeekClient } from '../llm/deepseek-client.js';

// ============================================================================
// Active Experimenter — HExA-style autonomous experimentation
// ============================================================================

export interface ExperimenterConfig {
  domain: SkillDomain;
  experimentsPerCycle: number;
  trialsPerExperiment: number;
  significanceThreshold: number; // p-value threshold
  effectSizeThreshold: number;   // Cohen's d threshold
}

const DEFAULT_EXPERIMENTER_CONFIG: ExperimenterConfig = {
  domain: 'coding',
  experimentsPerCycle: 5,
  trialsPerExperiment: 20,
  significanceThreshold: 0.05,
  effectSizeThreshold: 0.2,
};

// Known web/coding/bioinfo patterns for gap analysis
const KNOWN_PATTERNS: Record<SkillDomain, string[]> = {
  coding: [
    'code-generation', 'code-debugging', 'code-refactoring', 'test-generation',
    'code-review', 'documentation-generation', 'dependency-analysis',
    'error-handling', 'async-patterns', 'type-safety', 'api-integration',
    'performance-optimization', 'security-audit', 'migration-script',
    'code-formatting', 'import-organization', 'dead-code-detection',
    'complexity-analysis', 'interface-extraction', 'mock-generation',
  ],
  bioinfo: [
    'sequence-alignment', 'variant-calling', 'gene-expression-analysis',
    'differential-expression', 'pathway-enrichment', 'go-term-analysis',
    'protein-structure-prediction', 'domain-annotation', 'motif-discovery',
    'phylogenetic-tree', 'genome-assembly', 'read-mapping',
    'quality-control', 'normalization', 'batch-correction',
    'network-analysis', 'drug-target-prediction', 'literature-mining',
    'data-fetch-ncbi', 'data-fetch-ensembl', 'data-fetch-uniprot',
  ],
};

export class ActiveExperimenter {
  private config: ExperimenterConfig;
  private library: SkillLibrary;
  private qualityGate: QualityControlGate;
  private sandbox: Sandbox;
  private llm: DeepSeekClient;
  private hypothesisLedger: Map<string, { hypothesis: Hypothesis; result: 'supported' | 'refuted' | 'inconclusive'; timestamp: string }> = new Map();

  constructor(
    library: SkillLibrary,
    config?: Partial<ExperimenterConfig>,
  ) {
    this.config = { ...DEFAULT_EXPERIMENTER_CONFIG, ...config };
    this.library = library;
    this.qualityGate = new QualityControlGate();
    this.sandbox = new Sandbox();
    this.llm = new DeepSeekClient();
  }

  /** Run one full experiment cycle */
  async runExperimentCycle(): Promise<ExperimentResult[]> {
    console.log(`\n🔬 Starting Active Experimentation Cycle (domain: ${this.config.domain})`);

    // Phase 1: Gap analysis
    const gapReport = this.analyzeGaps();
    console.log(`   Coverage: ${(gapReport.coverageRate * 100).toFixed(1)}%`);
    console.log(`   Uncovered patterns: ${gapReport.uncoveredPatterns.length}`);

    if (gapReport.uncoveredPatterns.length === 0) {
      console.log('   No gaps to explore — skipping experimentation.');
      return [];
    }

    // Phase 2: Generate hypotheses
    const hypotheses = await this.generateHypotheses(gapReport);
    console.log(`   Generated ${hypotheses.length} hypotheses`);

    // Phase 3: Run experiments
    const results: ExperimentResult[] = [];
    for (const hypothesis of hypotheses.slice(0, this.config.experimentsPerCycle)) {
      console.log(`\n   🧪 Testing: ${hypothesis.statement.slice(0, 80)}...`);
      
      const result = await this.runExperiment(hypothesis);
      results.push(result);

      if (result.outcome === 'skill_created') {
        console.log(`   ✅ Skill created: ${result.skill!.name}`);
      } else if (result.outcome === 'hypothesis_refuted') {
        console.log(`   ❌ Hypothesis refuted`);
      } else {
        console.log(`   ⏸️  Inconclusive`);
      }
    }

    return results;
  }

  // ============================================================================
  // Phase 1: Gap Analysis
  // ============================================================================
  analyzeGaps(): GapReport {
    const coverageMap = this.library.buildCoverageMap(this.config.domain);
    const knownPatterns = KNOWN_PATTERNS[this.config.domain];
    
    const coveredPatterns: string[] = [];
    const uncoveredPatterns: string[] = [];

    for (const pattern of knownPatterns) {
      const key = `${this.config.domain}:${pattern}`;
      if (coverageMap.has(key)) {
        coveredPatterns.push(pattern);
      } else {
        uncoveredPatterns.push(pattern);
      }
    }

    const coverageRate = coveredPatterns.length / knownPatterns.length;

    // Generate exploration recommendations
    const recommendedExplorations = uncoveredPatterns.slice(0, 5).map(p => 
      `Explore "${p}" — pattern uncovered in ${this.config.domain} domain`
    );

    return {
      domain: this.config.domain,
      coveredPatterns,
      uncoveredPatterns,
      coverageRate,
      recommendedExplorations,
    };
  }

  // ============================================================================
  // Phase 2: Hypothesis Generation
  // ============================================================================
  private async generateHypotheses(gapReport: GapReport): Promise<Hypothesis[]> {
    if (gapReport.uncoveredPatterns.length === 0) return [];

    const systemPrompt = `You are an EXPERIMENTER agent designing falsifiable hypotheses.

For each uncovered capability pattern, formulate a hypothesis:
"If I [specific approach], then [measurable outcome] on [context]"

Each hypothesis MUST be:
- Falsifiable: a clear criterion would disprove it
- Testable: can be verified with automated experiments
- Specific: mentions concrete techniques, not vague ideas

Output a JSON array of Hypothesis objects.`;

    const userPrompt = `Domain: ${this.config.domain}
Uncovered patterns: ${gapReport.uncoveredPatterns.slice(0, 10).join(', ')}

For ${this.config.domain === 'coding' ? 'AI coding' : 'bioinformatics'} domain:
- Treatment: a novel approach/technique
- Control: current best practice / baseline approach
- Metric: measurable outcome (accuracy, speed, coverage, etc.)
- Falsification criterion: what result would disprove the hypothesis

Generate ${this.config.experimentsPerCycle} hypotheses. Output JSON.`;

    const hypotheses = await this.llm.completeJSON<Hypothesis[]>(systemPrompt, userPrompt, {
      temperature: 0.6,
      maxTokens: 4096,
    });

    return hypotheses.map((h, i) => ({
      id: `hypothesis-${Date.now()}-${i}`,
      domain: this.config.domain,
      statement: h.statement,
      intervention: h.intervention || h.statement,
      control: h.control || 'baseline approach',
      metric: h.metric || 'success rate',
      falsificationCriterion: h.falsificationCriterion || 'No significant improvement over control',
    }));
  }

  // ============================================================================
  // Phase 3-5: Run Experiment
  // ============================================================================
  private async runExperiment(hypothesis: Hypothesis): Promise<ExperimentResult> {
    // Design the experiment
    const design = await this.designExperiment(hypothesis);
    
    // Run trials
    const trialResults = await this.runTrials(design);
    
    // Analyze
    const analysis = this.statisticalAnalysis(trialResults);
    
    // Decide
    if (analysis.significant && analysis.treatmentBetterRate > 0.5) {
      // Hypothesis supported → crystallize skill
      const skill = await this.crystallizeSkill(hypothesis, design, analysis);
      const gateResult = await this.qualityGate.evaluate(skill, this.library);
      
      if (gateResult.decision === 'ADMIT') {
        await this.library.add(skill);
        this.hypothesisLedger.set(hypothesis.id, { 
          hypothesis, result: 'supported', timestamp: new Date().toISOString() 
        });
        return { outcome: 'skill_created', hypothesis, analysis, skill, gateResult };
      }
    }

    this.hypothesisLedger.set(hypothesis.id, {
      hypothesis,
      result: analysis.significant ? 'refuted' : 'inconclusive',
      timestamp: new Date().toISOString(),
    });

    return {
      outcome: analysis.significant ? 'hypothesis_refuted' : 'inconclusive',
      hypothesis,
      analysis,
    };
  }

  private async designExperiment(hypothesis: Hypothesis): Promise<ExperimentDesign> {
    const systemPrompt = `Design a controlled experiment for this hypothesis.

Create:
1. Treatment function code (the new approach)
2. Control function code (the baseline)
3. Test cases with inputs and expected behavior

Output JSON ExperimentDesign.`;

    const userPrompt = `Hypothesis: ${hypothesis.statement}
Domain: ${this.config.domain}
Treatment: ${hypothesis.intervention}
Control: ${hypothesis.control}
Metric: ${hypothesis.metric}

Design the experiment. Output JSON.`;

    const design = await this.llm.completeJSON<ExperimentDesign>(systemPrompt, userPrompt, {
      temperature: 0.3,
      maxTokens: 4096,
    });

    return {
      hypothesisId: hypothesis.id,
      treatment: design.treatment || '// treatment function',
      control: design.control || '// control function',
      testCases: design.testCases || this.generateDefaultTestCases(),
      nTrials: this.config.trialsPerExperiment,
      metric: hypothesis.metric,
    };
  }

  private async runTrials(design: ExperimentDesign): Promise<TrialResult[]> {
    const results: TrialResult[] = [];
    
    for (const testCase of design.testCases) {
      for (let trial = 0; trial < design.nTrials; trial++) {
        const treatmentStart = Date.now();
        let treatmentResult: { output?: unknown; error?: string };
        try {
          const sandboxResult = await this.sandbox.run(design.treatment, testCase.input as Record<string, unknown>);
          treatmentResult = { output: sandboxResult.output, error: sandboxResult.stderr || undefined };
        } catch (err) {
          treatmentResult = { error: err instanceof Error ? err.message : String(err) };
        }
        const treatmentDuration = Date.now() - treatmentStart;

        const controlStart = Date.now();
        let controlResult: { output?: unknown; error?: string };
        try {
          const sandboxResult = await this.sandbox.run(design.control, testCase.input as Record<string, unknown>);
          controlResult = { output: sandboxResult.output, error: sandboxResult.stderr || undefined };
        } catch (err) {
          controlResult = { error: err instanceof Error ? err.message : String(err) };
        }
        const controlDuration = Date.now() - controlStart;

        results.push({
          testCaseId: testCase.id,
          trial,
          treatment: { output: treatmentResult.output, error: treatmentResult.error, durationMs: treatmentDuration },
          control: { output: controlResult.output, error: controlResult.error, durationMs: controlDuration },
          success: !treatmentResult.error,
        });
      }
    }

    return results;
  }

  private statisticalAnalysis(trialResults: TrialResult[]): StatisticalAnalysis {
    const treatmentSuccesses = trialResults.filter(t => !t.treatment.error).length;
    const controlSuccesses = trialResults.filter(t => !t.control.error).length;
    const total = trialResults.length;

    const treatmentRate = treatmentSuccesses / total;
    const controlRate = controlSuccesses / total;
    const treatmentBetterRate = treatmentRate;

    // Simple effect size: rate difference
    const effectSize = treatmentRate - controlRate;

    // Simple t-test approximation via z-test for proportions
    const pooledRate = (treatmentSuccesses + controlSuccesses) / (2 * total);
    const se = Math.sqrt(pooledRate * (1 - pooledRate) * (2 / total));
    const z = se > 0 ? Math.abs(effectSize) / se : 0;

    // Approximate p-value from z-score (two-tailed)
    const pValue = 2 * (1 - this.normalCDF(z));

    const significant = pValue < this.config.significanceThreshold && 
                        Math.abs(effectSize) > this.config.effectSizeThreshold;

    return {
      effectSize: Math.round(effectSize * 1000) / 1000,
      pValue: Math.round(pValue * 10000) / 10000,
      treatmentBetterRate: Math.round(treatmentBetterRate * 100) / 100,
      significant,
      summary: significant
        ? `Treatment outperformed control by ${(effectSize * 100).toFixed(1)}% (p=${pValue.toFixed(4)})`
        : `No significant difference (p=${pValue.toFixed(4)}, effect=${effectSize.toFixed(3)})`,
    };
  }

  private async crystallizeSkill(
    hypothesis: Hypothesis,
    design: ExperimentDesign,
    analysis: StatisticalAnalysis,
  ): Promise<Skill> {
    const systemPrompt = `Crystallize a successful experiment into a reusable skill.

Create a Skill object with:
- name: descriptive, PascalCase
- description: what it does and when to use it
- code: the treatment function as TypeScript
- verification: how to check the output
- parameters: explicit typed parameters
- preconditions and postconditions

Output JSON matching the Skill schema.`;

    const userPrompt = `Hypothesis supported: ${hypothesis.statement}
Effect size: ${analysis.effectSize}
Treatment approach: ${hypothesis.intervention}

Treatment code:
\`\`\`typescript
${design.treatment.slice(0, 1500)}
\`\`\`

Crystallize into a reusable skill. Output JSON.`;

    const skillData = await this.llm.completeJSON<Partial<Skill>>(systemPrompt, userPrompt, {
      temperature: 0.3,
      maxTokens: 4096,
    });

    const now = new Date().toISOString();
    return {
      id: `exp-${skillData.name?.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'experiment'}-${Date.now().toString(36)}`,
      name: skillData.name || `Experimental-${Date.now().toString(36)}`,
      description: skillData.description || hypothesis.statement,
      domain: hypothesis.domain,
      category: skillData.category || (hypothesis.domain === 'coding' ? 'code-generation' : 'sequence-analysis'),
      code: skillData.code || design.treatment,
      parameters: skillData.parameters || [],
      preconditions: skillData.preconditions || [],
      postconditions: skillData.postconditions || [],
      sideEffects: skillData.sideEffects || ['none'],
      verification: skillData.verification || 'function verify(o: unknown) { return { pass: true }; }',
      regressionTests: skillData.regressionTests || [],
      version: 1,
      parentIds: [],
      originMethod: 'experiment',
      createdAt: now,
      updatedAt: now,
      successHistory: [],
      embedding: [],
      reviewStatus: 'pending',
    };
  }

  // ── Helpers ──

  private generateDefaultTestCases(): ExperimentTestCase[] {
    return [
      {
        id: 'tc-default-1',
        description: 'Default test case',
        input: { task: 'Sample task for experimentation' },
        expectedBehavior: 'Function executes without error',
      },
    ];
  }

  private normalCDF(x: number): number {
    // Abramowitz and Stegun approximation
    const a1 =  0.254829592;
    const a2 = -0.284496736;
    const a3 =  1.421413741;
    const a4 = -1.453152027;
    const a5 =  1.061405429;
    const p  =  0.3275911;
    
    const sign = x < 0 ? -1 : 1;
    x = Math.abs(x) / Math.sqrt(2);
    
    const t = 1.0 / (1.0 + p * x);
    const y = 1.0 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);
    
    return 0.5 * (1.0 + sign * y);
  }
}
