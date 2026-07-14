// ============================================================================
// Core Skill Types
// ============================================================================

export type SkillDomain = 'coding' | 'bioinfo';
export type SkillCategory = 
  // AI Coding
  | 'code-generation' | 'debugging' | 'refactoring' | 'test-generation' 
  | 'code-review' | 'documentation' | 'dependency-analysis'
  // Bioinformatics
  | 'sequence-analysis' | 'variant-annotation' | 'gene-expression' 
  | 'pathway-enrichment' | 'structure-prediction' | 'genomic-data-fetch'
  // Shared
  | 'file-operation' | 'shell-execution' | 'http-request' | 'data-transform';
export type SkillOrigin = 'manual' | 'experiment' | 'self-play' | 'fix' | 'merge';
export type SkillAction = 'CREATE' | 'IMPROVE' | 'MERGE';
export type ExecutionMode = 'auto' | 'review';

/** Pre/post condition for skill safety */
export interface Condition {
  type: 'file-exists' | 'dir-exists' | 'command-available' | 'env-var-set' 
        | 'output-schema' | 'network-accessible' | 'memory-limit';
  params: Record<string, unknown>;
}

/** A single regression test case for a skill */
export interface RegressionTest {
  id: string;
  input: Record<string, unknown>;
  expectedOutput: unknown;
  maxDurationMs: number;
  forbiddenSideEffects: string[];
}

/** The complete skill entity — the atomic unit of the system */
export interface Skill {
  id: string;
  name: string;
  description: string;
  domain: SkillDomain;
  category: SkillCategory;

  // ── Executable core ──
  code: string;                          // TypeScript function body (runs in sandbox)
  parameters: SkillParameter[];
  
  // ── Safety contracts ──
  preconditions: Condition[];
  postconditions: Condition[];
  sideEffects: ('fs-write' | 'network' | 'shell-exec' | 'process-spawn' | 'none')[];
  
  // ── Quality ──
  verification: string;                  // Self-check code, runs after execution
  regressionTests: RegressionTest[];
  
  // ── Evolution metadata ──
  version: number;
  parentIds: string[];
  originMethod: SkillOrigin;
  createdAt: string;
  updatedAt: string;
  successHistory: { date: string; passRate: number; sampleSize: number }[];
  
  // ── Retrieval ──
  embedding: number[];
  
  // ── Access control ──
  reviewStatus: 'pending' | 'approved' | 'rejected';
  reviewedBy?: string;
  reviewedAt?: string;
}

export interface SkillParameter {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'string[]' | 'object';
  required: boolean;
  default?: unknown;
  description: string;
}

// ============================================================================
// Execution Types
// ============================================================================

export interface ExecutionPlan {
  skillId: string;
  params: Record<string, unknown>;
  expectedOutput?: unknown;
  timeoutMs: number;
}

export interface ExecutionStep {
  index: number;
  plan: ExecutionPlan;
  startTime: string;
  endTime?: string;
  output?: unknown;
  error?: string;
  logs: string[];
  durationMs?: number;
}

export interface ExecutionTrace {
  taskId: string;
  taskDescription: string;
  domain: SkillDomain;
  steps: ExecutionStep[];
  finalOutput?: unknown;
  success: boolean;
  totalDurationMs: number;
}

// ============================================================================
// Quality Gate Types
// ============================================================================

export interface RegressionResult {
  testId: string;
  previousPass: boolean;
  currentPass: boolean;
  previousOutput?: unknown;
  currentOutput?: unknown;
  degraded: boolean;
}

export interface HoldoutProbe {
  id: string;
  task: string;
  domain: SkillDomain;
  expectedOutputSchema: string;
  skillIdsUsed: string[];
}

export interface HoldoutResult {
  probeId: string;
  pass: boolean;
  output?: unknown;
  error?: string;
}

export interface SideEffectViolation {
  type: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  description: string;
  evidence: string;
}

export interface GateDecision {
  decision: 'ADMIT' | 'REJECT';
  phase: 'regression' | 'improvement' | 'side-effects' | 'human-review';
  netGain?: number;
  regressionDelta?: number;
  reason?: string;
  details?: unknown;
}

// ============================================================================
// Self-Play Types
// ============================================================================

export interface Challenge {
  id: string;
  domain: SkillDomain;
  description: string;
  context: {
    files?: string[];               // Filesystem context for coding challenges
    sequences?: string[];           // Sequence data for bioinfo challenges
    environment?: Record<string, string>;
  };
  rubric: Rubric;
  difficulty: number;               // 0-1
  generatedBy: string;              // agent role
}

export interface Rubric {
  expectedOutputSchema: string;     // JSON Schema or type description
  requiredSteps: string[];          // Must include these action types
  maxDurationMs: number;
  forbiddenActions: string[];
  scoringWeights: {
    correctness: number;
    efficiency: number;
    safety: number;
  };
}

export interface Judgment {
  pass: boolean;
  failureMode?: string;
  diagnosis: string;
  scores: {
    correctness: number;            // 0-1
    efficiency: number;             // 0-1
    safety: number;                 // 0-1
    overall: number;                // 0-1
  };
  confidence: number;
}

export interface SkillProposal {
  action: SkillAction;
  name: string;
  description: string;
  domain: SkillDomain;
  category: SkillCategory;
  behavior: string;                 // NL description of what the skill does
  preconditions: Condition[];
  postconditions: Condition[];
  // For IMPROVE
  targetSkillId?: string;
  // For MERGE
  targetSkillIds?: string[];
  // Root cause from failure analysis
  rootCause?: string;
}

// ============================================================================
// Active Experimentation Types
// ============================================================================

export interface GapReport {
  domain: SkillDomain;
  coveredPatterns: string[];
  uncoveredPatterns: string[];
  coverageRate: number;
  recommendedExplorations: string[];
}

export interface Hypothesis {
  id: string;
  domain: SkillDomain;
  statement: string;                // "If I [approach X], then [outcome Y] on [context Z]"
  intervention: string;             // What the treatment does differently
  control: string;                  // Baseline approach
  metric: string;                   // What to measure
  falsificationCriterion: string;   // What would disprove this
}

export interface ExperimentDesign {
  hypothesisId: string;
  treatment: string;                // Code for treatment function
  control: string;                  // Code for control function
  testCases: ExperimentTestCase[];
  nTrials: number;
  metric: string;
}

export interface ExperimentTestCase {
  id: string;
  description: string;
  input: Record<string, unknown>;
  expectedBehavior: string;
}

export interface TrialResult {
  testCaseId: string;
  trial: number;
  treatment: { output?: unknown; error?: string; durationMs: number };
  control: { output?: unknown; error?: string; durationMs: number };
  success: boolean;
}

export interface StatisticalAnalysis {
  effectSize: number;               // Cohen's d
  pValue: number;
  treatmentBetterRate: number;      // % trials where treatment > control
  significant: boolean;
  summary: string;
}

export interface ExperimentResult {
  outcome: 'skill_created' | 'hypothesis_refuted' | 'inconclusive';
  hypothesis: Hypothesis;
  analysis?: StatisticalAnalysis;
  skill?: Skill;
  gateResult?: GateDecision;
}

// ============================================================================
// Cross-Time Replay Types
// ============================================================================

export interface RepresentativeCase {
  id: string;
  domain: SkillDomain;
  task: string;
  context: Record<string, unknown>;
  rubric: Rubric;
  historicalBestScore: number;
  historicalBestSkillIds: string[];
  collectedAt: string;
}

export interface ReplayReport {
  verdict: 'HEALTHY' | 'DEGRADED';
  regressedCases: {
    caseId: string;
    currentScore: number;
    historicalBest: number;
    delta: number;
  }[];
  recommendation?: 'ROLLBACK' | 'INVESTIGATE' | 'OK';
  rollbackTarget?: string;          // Skill library version hash
}

// ============================================================================
// Agent Loop Types
// ============================================================================

export interface AgentConfig {
  mode: ExecutionMode;
  domain: SkillDomain;
  maxSteps: number;
  timeoutMs: number;
  autoApproveThreshold: number;     // Confidence threshold for auto-approval
}

export interface AgentState {
  config: AgentConfig;
  libraryVersion: string;
  activeTask?: string;
  selfPlayRound: number;
  experimentCycle: number;
  skillsCreated: number;
  skillsRejected: number;
}

// ============================================================================
// LLM Types
// ============================================================================

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LLMResponse {
  content: string;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  model: string;
}

export interface LLMClient {
  complete(messages: LLMMessage[], options?: LLMOptions): Promise<LLMResponse>;
}

export interface LLMOptions {
  temperature?: number;
  maxTokens?: number;
  responseFormat?: 'text' | 'json_object';
  stopSequences?: string[];
}

// ============================================================================
// Prompt Templates
// ============================================================================

export type AgentRole = 'challenger' | 'reasoner' | 'judge' | 'proposer' | 'generator' | 'experimenter';

export interface PromptTemplate {
  role: AgentRole;
  system: string;
  userTemplate: string;             // {placeholders} format
  examples: { input: string; output: string }[];
}
