import type { RepresentativeCase, ReplayReport } from '../types/index.js';
import { SkillLibrary } from '../core/skill-library.js';
import { DeepSeekClient } from '../llm/deepseek-client.js';

// ============================================================================
// Cross-Time Replay — prevents skill library degradation
// ============================================================================

export class CrossTimeReplay {
  private library: SkillLibrary;
  private llm: DeepSeekClient;
  private representativeCases: RepresentativeCase[] = [];
  private historicalVersions: Map<string, { version: number; hash: string; caseScores: Map<string, number> }> = new Map();
  private maxCases: number = 200;

  constructor(library: SkillLibrary) {
    this.library = library;
    this.llm = new DeepSeekClient();
  }

  /** Add a representative case for future replay */
  sampleCase(case_: RepresentativeCase): void {
    // Diversity sampling: try to maintain coverage across domains, difficulties, and patterns
    if (this.representativeCases.length >= this.maxCases) {
      // Remove the least diverse case (most similar to others)
      this.removeLeastDiverse();
    }
    this.representativeCases.push(case_);
  }

  /** Evaluate current library against historical representative cases */
  async evaluateLibrary(): Promise<ReplayReport> {
    if (this.representativeCases.length === 0) {
      return { verdict: 'HEALTHY', regressedCases: [] };
    }

    // Snapshot current state
    const snapshot = this.library.snapshot();
    this.historicalVersions.set(snapshot.hash, {
      version: snapshot.version,
      hash: snapshot.hash,
      caseScores: new Map(),
    });

    const regressedCases: ReplayReport['regressedCases'] = [];
    const caseScores = new Map<string, number>();

    // Evaluate each representative case
    for (const case_ of this.representativeCases) {
      const currentScore = await this.evaluateCase(case_);
      caseScores.set(case_.id, currentScore);

      if (currentScore < case_.historicalBestScore - 0.1) { // 10% degradation threshold
        regressedCases.push({
          caseId: case_.id,
          currentScore: Math.round(currentScore * 100) / 100,
          historicalBest: Math.round(case_.historicalBestScore * 100) / 100,
          delta: Math.round((currentScore - case_.historicalBestScore) * 100) / 100,
        });
      }
    }

    // Store scores for this version
    const versionEntry = this.historicalVersions.get(snapshot.hash);
    if (versionEntry) {
      versionEntry.caseScores = caseScores;
    }

    const totalCases = this.representativeCases.length;
    const regressedRatio = regressedCases.length / totalCases;

    if (regressedRatio > 0.25) {
      // More than 25% regressed — serious degradation
      const bestVersion = await this.findBestHistoricalVersion();
      
      return {
        verdict: 'DEGRADED',
        regressedCases,
        recommendation: 'ROLLBACK',
        rollbackTarget: bestVersion,
      };
    } else if (regressedRatio > 0.1) {
      return {
        verdict: 'DEGRADED',
        regressedCases,
        recommendation: 'INVESTIGATE',
      };
    }

    return { verdict: 'HEALTHY', regressedCases: [] };
  }

  /** Get all representative cases */
  getRepresentativeCases(): RepresentativeCase[] {
    return this.representativeCases;
  }

  /** Manual rollback to a specific version */
  async rollback(versionHash: string): Promise<void> {
    // In a full implementation, we'd restore the library from a snapshot
    // For now, we log the intent
    console.warn(`[CrossTimeReplay] Rollback to ${versionHash} requested — manual intervention needed.`);
  }

  // ── Private ──

  private async evaluateCase(case_: RepresentativeCase): Promise<number> {
    // Search for skills that could handle this case
    const relevantSkills = this.library.search(case_.task, {
      domain: case_.domain,
      topK: 3,
    });

    if (relevantSkills.length === 0) return 0;

    // Evaluate how well the available skills cover this case
    // Score based on relevance score overlap + skill coverage
    const topScore = relevantSkills[0].score;
    
    // Check if the historically-best skills are still in the library
    const historicalSkillsAvailable = case_.historicalBestSkillIds
      .filter(id => this.library.get(id) !== undefined).length;
    const historicalCoverage = case_.historicalBestSkillIds.length > 0
      ? historicalSkillsAvailable / case_.historicalBestSkillIds.length
      : 0.5;

    // Combined score
    return topScore * 0.6 + historicalCoverage * 0.4;
  }

  private async findBestHistoricalVersion(): Promise<string | undefined> {
    let bestHash: string | undefined;
    let bestScore = -Infinity;

    for (const [hash, entry] of this.historicalVersions) {
      let totalScore = 0;
      for (const [, score] of entry.caseScores) {
        totalScore += score;
      }
      const avgScore = entry.caseScores.size > 0 
        ? totalScore / entry.caseScores.size 
        : 0;

      if (avgScore > bestScore) {
        bestScore = avgScore;
        bestHash = hash;
      }
    }

    return bestHash;
  }

  private removeLeastDiverse(): void {
    // Simple strategy: remove the oldest case
    // Better: compute pairwise similarity and remove the most redundant
    if (this.representativeCases.length === 0) return;
    
    // Remove oldest (first item) to maintain recency
    this.representativeCases.shift();
  }
}
