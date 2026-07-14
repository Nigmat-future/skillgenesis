import type { SkillDomain, ExecutionMode, Challenge, ExecutionTrace, Judgment, SkillProposal, Skill } from '../../types/index.js';
import { SkillLibrary } from '../../core/skill-library.js';
import { QualityControlGate } from '../../core/quality-gate.js';
import { ChallengerAgent } from './challenger.js';
import { ReasonerAgent } from './reasoner.js';
import { JudgeAgent } from './judge.js';
import { ProposerAgent } from './proposer.js';
import { GeneratorAgent } from './generator.js';
import { CrossTimeReplay } from '../cross-time-replay.js';

export interface SelfPlayConfig {
  roundsPerCycle: number;
  domain: SkillDomain;
  mode: ExecutionMode;
  replayIntervalRounds: number;
}

const DEFAULT_SELF_PLAY_CONFIG: SelfPlayConfig = {
  roundsPerCycle: 10,
  domain: 'coding',
  mode: 'review',
  replayIntervalRounds: 50,
};

export interface SelfPlayStats {
  rounds: number;
  challengesGenerated: number;
  challengesSolved: number;
  skillsCreated: number;
  skillsImproved: number;
  skillsMerged: number;
  skillsRejected: number;
  lastRunAt: string;
}

export class SelfPlayOrchestrator {
  private config: SelfPlayConfig;
  private library: SkillLibrary;
  private qualityGate: QualityControlGate;
  private challenger: ChallengerAgent;
  private reasoner: ReasonerAgent;
  private judge: JudgeAgent;
  private proposer: ProposerAgent;
  private generator: GeneratorAgent;
  private crossTimeReplay: CrossTimeReplay;

  private history: {
    challenges: Challenge[];
    failures: { challenge: Challenge; trace: ExecutionTrace; judgment: Judgment }[];
    successes: { challenge: Challenge; trace: ExecutionTrace; judgment: Judgment }[];
    proposals: SkillProposal[];
  };

  private stats: SelfPlayStats;

  constructor(
    library: SkillLibrary,
    config?: Partial<SelfPlayConfig>,
  ) {
    this.config = { ...DEFAULT_SELF_PLAY_CONFIG, ...config };
    this.library = library;
    this.qualityGate = new QualityControlGate({ mode: this.config.mode });
    this.challenger = new ChallengerAgent();
    this.reasoner = new ReasonerAgent();
    this.judge = new JudgeAgent();
    this.proposer = new ProposerAgent();
    this.generator = new GeneratorAgent();
    this.crossTimeReplay = new CrossTimeReplay(library);

    this.history = {
      challenges: [],
      failures: [],
      successes: [],
      proposals: [],
    };

    this.stats = {
      rounds: 0,
      challengesGenerated: 0,
      challengesSolved: 0,
      skillsCreated: 0,
      skillsImproved: 0,
      skillsMerged: 0,
      skillsRejected: 0,
      lastRunAt: '',
    };
  }

  /** Run one full self-play cycle */
  async runCycle(options?: {
    rounds?: number;
    onRound?: (round: number, result: RoundResult) => void;
    humanReviewer?: (skill: Skill, diff: string) => Promise<boolean>;
  }): Promise<SelfPlayStats> {
    const rounds = options?.rounds ?? this.config.roundsPerCycle;
    console.log(`\n🎮 Starting Self-Play Cycle: ${rounds} rounds (domain: ${this.config.domain})`);
    console.log('─'.repeat(60));

    for (let r = 0; r < rounds; r++) {
      this.stats.rounds++;
      console.log(`\n┌─ Round ${this.stats.rounds} ───────────────────────────────┐`);

      const result = await this.runRound(options?.humanReviewer);

      if (options?.onRound) {
        options.onRound(this.stats.rounds, result);
      }

      // Periodically run Cross-Time Replay to detect degradation
      if (this.stats.rounds % this.config.replayIntervalRounds === 0) {
        console.log('\n🔄 Running Cross-Time Replay...');
        const replayReport = await this.crossTimeReplay.evaluateLibrary();
        if (replayReport.verdict === 'DEGRADED') {
          console.warn(`⚠️  Library degradation detected! ${replayReport.regressedCases.length} cases regressed.`);
          // CrossTimeReplay handles rollback internally
        } else {
          console.log('✅ Library healthy — no degradation detected.');
        }
      }

      console.log('└──────────────────────────────────────────────┘');
    }

    this.stats.lastRunAt = new Date().toISOString();
    
    console.log('\n📊 Self-Play Cycle Complete');
    console.log(`   Rounds: ${this.stats.rounds}`);
    console.log(`   Solved: ${this.stats.challengesSolved}/${this.stats.challengesGenerated}`);
    console.log(`   Skills: ${this.stats.skillsCreated} created, ${this.stats.skillsImproved} improved, ${this.stats.skillsMerged} merged, ${this.stats.skillsRejected} rejected`);
    console.log(`   Library size: ${this.library.size}`);

    return this.stats;
  }

  /** Run a single self-play round */
  private async runRound(
    humanReviewer?: (skill: Skill, diff: string) => Promise<boolean>,
  ): Promise<RoundResult> {
    // Step 1: Generate challenge
    const challenge = await this.challenger.generateChallenge(
      this.library,
      this.config.domain,
      {
        recentFailures: (c: Challenge, reason: string) => 
          this.history.failures.filter(f => f.challenge.id !== c.id).map(f => f.challenge).slice(0, 5),
        recentSuccesses: (c: Challenge) =>
          this.history.successes.filter(s => s.challenge.id !== c.id).map(s => s.challenge).slice(0, 5),
      },
    );
    this.history.challenges.push(challenge);
    this.stats.challengesGenerated++;
    console.log(`│ Challenge: ${challenge.description.slice(0, 60)}...`);

    // Step 2: Try to solve
    const trace = await this.reasoner.solve(challenge, this.library);
    console.log(`│ Steps: ${trace.steps.length} | Success: ${trace.success}`);

    // Step 3: Judge
    const judgment = await this.judge.evaluate(challenge, trace);
    console.log(`│ Judgment: ${judgment.pass ? '✅ PASS' : '❌ FAIL'} (score: ${judgment.scores.overall.toFixed(2)})`);

    if (judgment.pass) {
      this.stats.challengesSolved++;
      this.history.successes.push({ challenge, trace, judgment });

      // Sample for Cross-Time Replay
      this.crossTimeReplay.sampleCase({
        id: challenge.id,
        domain: challenge.domain,
        task: challenge.description,
        context: challenge.context,
        rubric: challenge.rubric,
        historicalBestScore: judgment.scores.overall,
        historicalBestSkillIds: trace.steps.map(s => s.plan.skillId),
        collectedAt: new Date().toISOString(),
      });

      // If the solution was novel (used new skill combinations), try to crystallize
      if (trace.steps.length > 1 && trace.steps.some(s => {
        const skill = this.library.get(s.plan.skillId);
        return skill && skill.originMethod !== 'manual';
      })) {
        console.log('│ Novel skill composition detected — attempting crystallization...');
        // Could crystallize the composition as a new composite skill
      }

      return { challenge, trace, judgment, proposal: undefined, skillCreated: false };
    }

    // Step 4: Analyze failure → propose change
    this.history.failures.push({ challenge, trace, judgment });
    
    const proposal = await this.proposer.analyzeFailure(
      challenge, trace, judgment, this.library,
    );
    this.history.proposals.push(proposal);
    console.log(`│ Proposal: ${proposal.action} "${proposal.name}"`);

    // Step 5: Generate skill code
    const candidate = await this.generator.generateSkill(proposal, this.library);
    console.log(`│ Generated: ${candidate.name} (${candidate.parameters.length} params, ${candidate.sideEffects.join(',')})`);

    // Step 6: Quality Gate
    const gateResult = await this.qualityGate.evaluate(candidate, this.library, humanReviewer);
    console.log(`│ Gate: ${gateResult.decision} (${gateResult.phase})`);

    if (gateResult.decision === 'ADMIT') {
      await this.library.add(candidate);
      
      switch (proposal.action) {
        case 'CREATE': this.stats.skillsCreated++; break;
        case 'IMPROVE': this.stats.skillsImproved++; break;
        case 'MERGE': this.stats.skillsMerged++; break;
      }
      
      console.log(`│ ✅ Skill admitted: ${candidate.name}`);
    } else {
      this.stats.skillsRejected++;
      console.log(`│ ❌ Skill rejected: ${gateResult.reason}`);
    }

    return { challenge, trace, judgment, proposal, skillCreated: gateResult.decision === 'ADMIT', candidate };
  }

  /** Get library snapshot for rollback */
  getSnapshot(): { version: number; hash: string } {
    const snap = this.library.snapshot();
    return { version: snap.version, hash: snap.hash };
  }

  /** Get stats */
  getStats(): SelfPlayStats {
    return { ...this.stats };
  }
}

// ── Types ──

export interface RoundResult {
  challenge: Challenge;
  trace: ExecutionTrace;
  judgment: Judgment;
  proposal?: SkillProposal;
  skillCreated: boolean;
  candidate?: Skill;
}
