import type { 
  Skill, SkillDomain, SkillCategory, SkillOrigin, SkillAction,
  Condition, SkillParameter, RegressionTest 
} from '../types/index.js';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

// ============================================================================
// Simple text embedding (keyword overlap + TF-IDF-like scoring)
// For production, replace with an embedding API (OpenAI text-embedding-3-small, etc.)
// ============================================================================
function simpleEmbed(text: string, vocabularySize = 256): number[] {
  const tokens = text.toLowerCase()
    .replace(/[^a-z0-9_$]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length > 1);

  // Build TF vector over a fixed-size vocabulary based on char n-grams
  const vec = new Array(vocabularySize).fill(0);
  
  for (const token of tokens) {
    // Simple hash to map token to vector index
    let hash = 0;
    for (let i = 0; i < token.length; i++) {
      hash = ((hash << 5) - hash + token.charCodeAt(i)) | 0;
    }
    const idx = Math.abs(hash) % vocabularySize;
    vec[idx] += 1;
  }

  // Normalize
  const magnitude = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0));
  if (magnitude > 0) {
    for (let i = 0; i < vec.length; i++) vec[i] /= magnitude;
  }

  return vec;
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot; // Already normalized
}

// ============================================================================
// Skill Library
// ============================================================================

export interface SkillSearchResult {
  skill: Skill;
  score: number; // 0-1 cosine similarity
}

export class SkillLibrary {
  private skills: Map<string, Skill> = new Map();
  private domainIndex: Map<SkillDomain, Set<string>> = new Map();
  private categoryIndex: Map<SkillCategory, Set<string>> = new Map();
  private version: number = 0;
  private persistencePath: string;

  constructor(persistencePath = '.evolving-agent/skills.json') {
    this.persistencePath = persistencePath;
  }

  /** Add a new skill to the library */
  add(skill: Skill): void {
    if (this.skills.has(skill.id)) {
      throw new Error(`Skill ${skill.id} already exists. Use update() for existing skills.`);
    }

    // Compute embedding if not provided
    if (!skill.embedding || skill.embedding.length === 0) {
      const embedText = `${skill.name} ${skill.description} ${skill.category} ${skill.domain}`;
      skill.embedding = simpleEmbed(embedText);
    }

    this.skills.set(skill.id, { ...skill });
    this.indexSkill(skill);
    this.version++;
  }

  /** Update an existing skill (version bump) */
  update(skillId: string, updates: Partial<Skill>): Skill {
    const existing = this.skills.get(skillId);
    if (!existing) throw new Error(`Skill ${skillId} not found`);

    // Remove from old indices
    this.deindexSkill(existing);

    const updated: Skill = {
      ...existing,
      ...updates,
      id: skillId, // ID never changes
      version: existing.version + 1,
      parentIds: [...existing.parentIds, existing.id],
      updatedAt: new Date().toISOString(),
      embedding: updates.embedding ?? existing.embedding,
    };

    // Recompute embedding if description/name changed
    if (updates.description || updates.name || updates.category) {
      const embedText = `${updated.name} ${updated.description} ${updated.category} ${updated.domain}`;
      updated.embedding = simpleEmbed(embedText);
    }

    this.skills.set(skillId, updated);
    this.indexSkill(updated);
    this.version++;
    return updated;
  }

  /** Get a skill by ID */
  get(id: string): Skill | undefined {
    return this.skills.get(id);
  }

  /** Remove a skill */
  remove(id: string): boolean {
    const skill = this.skills.get(id);
    if (!skill) return false;
    this.deindexSkill(skill);
    this.skills.delete(id);
    this.version++;
    return true;
  }

  /** Semantic search: find top-K skills matching a query */
  search(query: string, options?: { domain?: SkillDomain; topK?: number; minScore?: number }): SkillSearchResult[] {
    const queryEmbed = simpleEmbed(query);
    const topK = options?.topK ?? 5;
    const minScore = options?.minScore ?? 0.1;
    
    const results: SkillSearchResult[] = [];

    for (const skill of this.skills.values()) {
      if (options?.domain && skill.domain !== options.domain) continue;

      // Combine embedding similarity + keyword match for better recall
      const simScore = cosineSimilarity(queryEmbed, skill.embedding);
      
      // Bonus for exact keyword matches
      const queryTokens = new Set(query.toLowerCase().split(/\s+/));
      const descTokens = new Set(skill.description.toLowerCase().split(/\s+/));
      const nameTokens = new Set(skill.name.toLowerCase().replace(/[-_]/g, ' ').split(/\s+/));
      const keywordOverlap = [...queryTokens].filter(t => descTokens.has(t) || nameTokens.has(t)).length;
      const keywordBonus = Math.min(keywordOverlap * 0.05, 0.3);
      
      const score = simScore + keywordBonus;

      if (score >= minScore) {
        results.push({ skill, score });
      }
    }

    results.sort((a, b) => b.score - a.score);
    return results.slice(0, topK);
  }

  /** List all skills (optionally filtered by domain) */
  list(options?: { domain?: SkillDomain; category?: SkillCategory }): Skill[] {
    let result = [...this.skills.values()];
    if (options?.domain) result = result.filter(s => s.domain === options.domain);
    if (options?.category) result = result.filter(s => s.category === options.category);
    return result;
  }

  /** Skills that are safe to compose (call from other skills) */
  listComposable(): Skill[] {
    return [...this.skills.values()].filter(s => 
      s.reviewStatus === 'approved' && 
      s.sideEffects.every(se => se === 'none')
    );
  }

  /** Generate a summary of current capabilities for prompts */
  summarize(domain?: SkillDomain): string {
    const skills = domain ? this.list({ domain }) : this.list();
    if (skills.length === 0) return '(empty library)';

    const byCategory = new Map<string, string[]>();
    for (const s of skills) {
      const cat = s.category;
      if (!byCategory.has(cat)) byCategory.set(cat, []);
      byCategory.get(cat)!.push(`  - ${s.name} (v${s.version}, ${s.sideEffects.length > 0 ? 'has side effects' : 'pure'}): ${s.description.slice(0, 80)}`);
    }

    let summary = '';
    for (const [cat, items] of byCategory) {
      summary += `\n${cat} (${items.length} skills):\n${items.join('\n')}`;
    }
    return summary;
  }

  /** Build a coverage map for gap analysis */
  buildCoverageMap(domain: SkillDomain): Map<string, number> {
    const coverage = new Map<string, number>();
    const skills = this.list({ domain });

    for (const skill of skills) {
      // Extract covered patterns from skill name, description, and category
      const patterns = this.extractCoveragePatterns(skill);
      for (const pattern of patterns) {
        coverage.set(pattern, (coverage.get(pattern) ?? 0) + 1);
      }
    }

    return coverage;
  }

  /** Get library stats */
  stats(): { total: number; byDomain: Record<string, number>; byStatus: Record<string, number>; version: number } {
    const byDomain: Record<string, number> = {};
    const byStatus: Record<string, number> = {};
    
    for (const s of this.skills.values()) {
      byDomain[s.domain] = (byDomain[s.domain] ?? 0) + 1;
      byStatus[s.reviewStatus] = (byStatus[s.reviewStatus] ?? 0) + 1;
    }

    return {
      total: this.skills.size,
      byDomain,
      byStatus,
      version: this.version,
    };
  }

  /** Snapshot for rollback */
  snapshot(): { version: number; skills: Skill[]; hash: string } {
    const skills = [...this.skills.values()];
    const json = JSON.stringify(skills.map(s => ({ id: s.id, version: s.version })));
    const hash = crypto.createHash('sha256').update(json).digest('hex').slice(0, 12);
    return { version: this.version, skills, hash };
  }

  /** Persist to disk */
  async save(): Promise<void> {
    const dir = path.dirname(this.persistencePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const data = {
      version: this.version,
      savedAt: new Date().toISOString(),
      skills: [...this.skills.values()],
    };

    // Write atomically
    const tmpPath = this.persistencePath + '.tmp';
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2));
    fs.renameSync(tmpPath, this.persistencePath);
  }

  /** Load from disk */
  async load(): Promise<void> {
    if (!fs.existsSync(this.persistencePath)) return;

    const raw = fs.readFileSync(this.persistencePath, 'utf-8');
    const data = JSON.parse(raw);

    this.version = data.version ?? 0;
    this.skills.clear();
    this.domainIndex.clear();
    this.categoryIndex.clear();

    for (const skill of (data.skills ?? [])) {
      this.skills.set(skill.id, skill);
      this.indexSkill(skill);
    }
  }

  /** Total skill count */
  get size(): number {
    return this.skills.size;
  }

  // ── Private helpers ──

  private indexSkill(skill: Skill): void {
    if (!this.domainIndex.has(skill.domain)) {
      this.domainIndex.set(skill.domain, new Set());
    }
    this.domainIndex.get(skill.domain)!.add(skill.id);

    if (!this.categoryIndex.has(skill.category)) {
      this.categoryIndex.set(skill.category, new Set());
    }
    this.categoryIndex.get(skill.category)!.add(skill.id);
  }

  private deindexSkill(skill: Skill): void {
    this.domainIndex.get(skill.domain)?.delete(skill.id);
    this.categoryIndex.get(skill.category)?.delete(skill.id);
  }

  private extractCoveragePatterns(skill: Skill): string[] {
    const patterns: string[] = [];
    
    // Extract nouns and verbs from description as pattern indicators
    const desc = skill.description.toLowerCase();
    const name = skill.name.toLowerCase().replace(/[-_]/g, ' ');
    const combined = name + ' ' + desc;

    // Coding patterns
    const codingPatterns = [
      'read-file', 'write-file', 'parse-code', 'generate-code', 'refactor',
      'test', 'debug', 'review', 'format', 'lint', 'type-check',
      'async', 'promise', 'callback', 'error-handling', 'dependency',
      'import', 'export', 'class', 'function', 'interface', 'type',
    ];
    
    // Bioinfo patterns
    const bioinfoPatterns = [
      'fasta', 'fastq', 'sequence', 'alignment', 'variant', 'snp', 'indel',
      'gene-expression', 'fpkm', 'rpkm', 'differential-expression',
      'pathway', 'enrichment', 'go-term', 'kegg', 'reactome',
      'protein', 'structure', 'pdb', 'domain', 'motif',
      'blast', 'search', 'fetch', 'annotate', 'index',
    ];

    const relevantPatterns = skill.domain === 'coding' ? codingPatterns : bioinfoPatterns;
    
    for (const pattern of relevantPatterns) {
      if (combined.includes(pattern)) {
        patterns.push(`${skill.domain}:${pattern}`);
      }
    }

    // Also add the category itself
    patterns.push(`${skill.domain}:cat:${skill.category}`);

    return patterns;
  }
}
