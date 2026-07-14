import type { Skill, SkillDomain, ExecutionMode, AgentState, AgentConfig } from '../types/index.js';
import { SkillLibrary } from '../core/skill-library.js';
import { AgentExecutor } from '../core/agent-executor.js';
import { QualityControlGate } from '../core/quality-gate.js';
import { SelfPlayOrchestrator } from '../evolution/self-play/orchestrator.js';
import { ActiveExperimenter } from '../evolution/active-experimenter.js';
import { codingSeedSkills } from '../skills/coding/seed-skills.js';
import { bioinfoSeedSkills } from '../skills/bioinfo/seed-skills.js';

// ============================================================================
// Agent Loop — orchestrates all three subsystems
// ============================================================================

export interface AgentLoopConfig {
  mode: ExecutionMode;
  domain: SkillDomain;
  dataDir: string;
  selfPlayRoundsPerCycle: number;
  experimentCyclesPerRun: number;
  autoApproveThreshold: number;
}

const DEFAULT_LOOP_CONFIG: AgentLoopConfig = {
  mode: 'review',
  domain: 'coding',
  dataDir: '.evolving-agent',
  selfPlayRoundsPerCycle: 10,
  experimentCyclesPerRun: 3,
  autoApproveThreshold: 0.7,
};

export class AgentLoop {
  private config: AgentLoopConfig;
  private library: SkillLibrary;
  private executor: AgentExecutor;
  private qualityGate: QualityControlGate;
  private selfPlay: SelfPlayOrchestrator | null = null;
  private experimenter: ActiveExperimenter | null = null;
  private state: AgentState;

  // Background task handles
  private selfPlayInterval: ReturnType<typeof setInterval> | null = null;
  private experimentInterval: ReturnType<typeof setInterval> | null = null;

  constructor(config?: Partial<AgentLoopConfig>) {
    this.config = { ...DEFAULT_LOOP_CONFIG, ...config };
    
    this.library = new SkillLibrary(`${this.config.dataDir}/skills.json`);
    this.executor = new AgentExecutor(this.library, {
      domain: this.config.domain,
      mode: this.config.mode,
    });
    this.qualityGate = new QualityControlGate({ mode: this.config.mode });

    this.state = {
      config: {
        mode: this.config.mode,
        domain: this.config.domain,
        maxSteps: 10,
        timeoutMs: 120_000,
        autoApproveThreshold: this.config.autoApproveThreshold,
      },
      libraryVersion: '0',
      selfPlayRound: 0,
      experimentCycle: 0,
      skillsCreated: 0,
      skillsRejected: 0,
    };
  }

  /** Initialize: load skills, seed library, start background subsystems */
  async init(): Promise<void> {
    console.log('🔧 Initializing Evolving Agent...');
    console.log(`   Domain: ${this.config.domain} | Mode: ${this.config.mode}`);

    // Load persisted skills
    await this.library.load();
    console.log(`   Loaded ${this.library.size} skills from disk`);

    // Seed if empty
    if (this.library.size === 0) {
      await this.seedLibrary();
    }

    // Initialize background subsystems
    this.selfPlay = new SelfPlayOrchestrator(this.library, {
      domain: this.config.domain,
      mode: this.config.mode,
      roundsPerCycle: this.config.selfPlayRoundsPerCycle,
    });

    this.experimenter = new ActiveExperimenter(this.library, {
      domain: this.config.domain,
      experimentsPerCycle: this.config.experimentCyclesPerRun,
    });

    this.state.libraryVersion = this.library.snapshot().hash;

    console.log(`   ✅ Initialized — ${this.library.size} skills ready`);
  }

  /** Start the agent — enters interactive mode */
  async start(): Promise<void> {
    await this.init();

    // Start background subsystems
    this.startBackgroundEvolutions();

    // Display stats
    this.printStatus();

    console.log('\n💡 Commands:');
    console.log('   /task <description>  — Run a task');
    console.log('   /mode auto|review    — Switch execution mode');
    console.log('   /domain coding|bioinfo — Switch domain');
    console.log('   /skills              — List all skills');
    console.log('   /stats               — Show stats');
    console.log('   /evolve              — Trigger a self-play cycle');
    console.log('   /experiment          — Trigger an experiment cycle');
    console.log('   /save                — Persist skill library');
    console.log('   /quit                — Exit');
    console.log('');

    // From this point, user interacts via CLI which calls methods on this class
  }

  /** Execute a single user task */
  async executeTask(description: string): Promise<void> {
    const trace = await this.executor.execute(description);
    
    if (trace.success) {
      console.log(`\n✅ Task completed in ${(trace.totalDurationMs / 1000).toFixed(1)}s`);
      console.log(`   Steps: ${trace.steps.length}`);
      console.log(`   Output: ${JSON.stringify(trace.finalOutput).slice(0, 200)}`);
    } else {
      console.log(`\n❌ Task failed`);
      const failedSteps = trace.steps.filter(s => s.error);
      for (const step of failedSteps) {
        console.log(`   Step ${step.index}: ${step.error}`);
      }
    }
  }

  /** Trigger a self-play evolution cycle */
  async triggerSelfPlay(): Promise<void> {
    if (!this.selfPlay) {
      console.log('⚠️  Self-Play not initialized. Run init() first.');
      return;
    }

    console.log('\n🎮 Running Self-Play cycle...');
    
    const humanReviewer = this.config.mode === 'review'
      ? async (skill: import('../types/index.js').Skill, diff: string) => {
          console.log('\n' + '─'.repeat(60));
          console.log(diff);
          console.log('─'.repeat(60));
          
          // In CLI, ask user for approval
          const readline = await import('node:readline');
          const rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout,
          });
          
          return new Promise<boolean>(resolve => {
            rl.question('\nApprove this skill? [y/N] ', answer => {
              rl.close();
              resolve(answer.toLowerCase() === 'y' || answer.toLowerCase() === 'yes');
            });
          });
        }
      : undefined;

    const onRound = (round: number, result: any) => {
      console.log(`  Round ${round}: ${result.judgment.pass ? '✅' : '❌'} ${result.challenge.description.slice(0, 60)}...`);
      if (!result.judgment.pass && result.proposal) {
        console.log(`    → Proposed: ${result.proposal.action} "${result.proposal.name}"`);
        if (result.skillCreated) {
          console.log(`    → ✅ Skill admitted!`);
        } else if (result.candidate) {
          console.log(`    → ❌ Rejected by quality gate`);
        }
      }
    };

    const stats = await this.selfPlay.runCycle({ onRound, humanReviewer });
    
    this.state.selfPlayRound = stats.rounds;
    this.state.skillsCreated += stats.skillsCreated;
    this.state.skillsRejected += stats.skillsRejected;
    this.state.libraryVersion = this.library.snapshot().hash;
  }

  /** Trigger an active experimentation cycle */
  async triggerExperiment(): Promise<void> {
    if (!this.experimenter) {
      console.log('⚠️  Experimenter not initialized. Run init() first.');
      return;
    }

    console.log('\n🔬 Running Active Experimentation cycle...');
    const results = await this.experimenter.runExperimentCycle();
    
    this.state.experimentCycle++;
    
    const created = results.filter(r => r.outcome === 'skill_created').length;
    if (created > 0) {
      this.state.skillsCreated += created;
      this.state.libraryVersion = this.library.snapshot().hash;
    }
  }

  /** List all skills in the library */
  listSkills(filter?: string): void {
    const skills = this.library.list(
      filter === 'coding' || filter === 'bioinfo' ? { domain: filter } : undefined
    );

    if (skills.length === 0) {
      console.log('(empty)');
      return;
    }

    const byCategory = new Map<string, typeof skills>();
    for (const s of skills) {
      const cat = s.category;
      if (!byCategory.has(cat)) byCategory.set(cat, []);
      byCategory.get(cat)!.push(s);
    }

    for (const [cat, catSkills] of byCategory) {
      console.log(`\n── ${cat} (${catSkills.length}) ──`);
      for (const s of catSkills) {
        const status = s.reviewStatus === 'approved' ? '✅' : s.reviewStatus === 'pending' ? '⏳' : '❌';
        const origin = s.originMethod === 'manual' ? '👤' : s.originMethod === 'self-play' ? '🎮' : '🔬';
        console.log(`  ${status} ${origin} ${s.name} v${s.version} — ${s.description.slice(0, 70)}`);
      }
    }
  }

  /** Print current status */
  printStatus(): void {
    const stats = this.library.stats();
    console.log('\n📊 System Status');
    console.log(`   Domain: ${this.config.domain} | Mode: ${this.config.mode}`);
    console.log(`   Skills: ${stats.total} total (${stats.byStatus['approved'] || 0} approved, ${stats.byStatus['pending'] || 0} pending)`);
    console.log(`   Self-Play: ${this.state.selfPlayRound} rounds | Experiments: ${this.state.experimentCycle} cycles`);
    console.log(`   Created: ${this.state.skillsCreated} | Rejected: ${this.state.skillsRejected}`);
    console.log(`   Library: v${this.state.libraryVersion}`);
  }

  /** Switch execution mode */
  setMode(mode: ExecutionMode): void {
    this.config.mode = mode;
    this.state.config.mode = mode;
    this.qualityGate = new QualityControlGate({ mode });
    console.log(`✅ Mode switched to: ${mode}`);
  }

  /** Switch domain */
  setDomain(domain: SkillDomain): void {
    this.config.domain = domain;
    this.state.config.domain = domain;
    this.executor = new AgentExecutor(this.library, { domain, mode: this.config.mode });
    
    // Re-initialize subsystems for new domain
    this.selfPlay = new SelfPlayOrchestrator(this.library, {
      domain,
      mode: this.config.mode,
      roundsPerCycle: this.config.selfPlayRoundsPerCycle,
    });
    this.experimenter = new ActiveExperimenter(this.library, {
      domain,
      experimentsPerCycle: this.config.experimentCyclesPerRun,
    });
    
    console.log(`✅ Domain switched to: ${domain}`);
  }

  /** Save current library state */
  async save(): Promise<void> {
    await this.library.save();
    console.log(`✅ Saved ${this.library.size} skills to ${this.config.dataDir}/skills.json`);
  }

  /** Shutdown */
  async shutdown(): Promise<void> {
    this.stopBackgroundEvolutions();
    await this.save();
    console.log('👋 Goodbye!');
  }

  // Getter for library (for CLI inspection)
  getLibrary(): SkillLibrary {
    return this.library;
  }

  getConfig(): AgentLoopConfig {
    return this.config;
  }

  // ── Private ──

  private async seedLibrary(): Promise<void> {
    console.log('🌱 Seeding initial skill library...');
    
    const seeds = this.config.domain === 'coding' 
      ? codingSeedSkills 
      : bioinfoSeedSkills;

    // Always seed both domains so the library is diverse
    const allSeeds = [...codingSeedSkills, ...bioinfoSeedSkills];

    for (const skill of allSeeds) {
      await this.library.add(skill);
    }

    console.log(`   Seeded ${allSeeds.length} skills (${codingSeedSkills.length} coding + ${bioinfoSeedSkills.length} bioinfo)`);
  }

  private startBackgroundEvolutions(): void {
    // Background self-play: runs periodically
    const SELF_PLAY_INTERVAL = 5 * 60 * 1000; // Every 5 minutes
    this.selfPlayInterval = setInterval(async () => {
      console.log('\n🔄 [Background] Auto Self-Play cycle...');
      try {
        if (this.selfPlay) {
          await this.selfPlay.runCycle({ rounds: 3 }); // Shorter cycles in background
          this.state.selfPlayRound += 3;
          await this.save();
        }
      } catch (err) {
        console.error('Background self-play error:', err instanceof Error ? err.message : String(err));
      }
    }, SELF_PLAY_INTERVAL);

    // Background experimentation: runs periodically
    const EXPERIMENT_INTERVAL = 10 * 60 * 1000; // Every 10 minutes
    this.experimentInterval = setInterval(async () => {
      console.log('\n🔬 [Background] Auto Experimentation cycle...');
      try {
        if (this.experimenter) {
          await this.experimenter.runExperimentCycle();
          this.state.experimentCycle++;
          await this.save();
        }
      } catch (err) {
        console.error('Background experiment error:', err instanceof Error ? err.message : String(err));
      }
    }, EXPERIMENT_INTERVAL);

    console.log('   Background evolution: active (self-play every 5min, experiments every 10min)');
  }

  private stopBackgroundEvolutions(): void {
    if (this.selfPlayInterval) {
      clearInterval(this.selfPlayInterval);
      this.selfPlayInterval = null;
    }
    if (this.experimentInterval) {
      clearInterval(this.experimentInterval);
      this.experimentInterval = null;
    }
  }
}
