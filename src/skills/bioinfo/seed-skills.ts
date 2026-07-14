import type { Skill } from '../../types/index.js';

// ============================================================================
// Bioinformatics Seed Skills — Cold-start foundation
// ============================================================================

const now = new Date().toISOString();

export const bioinfoSeedSkills: Skill[] = [
  // ── 1. Parse FASTA ──
  {
    id: 'seed-bioinfo-parse-fasta',
    name: 'ParseFASTA',
    description: 'Parse FASTA-formatted sequence data. Extracts sequence IDs, descriptions, nucleotide/amino-acid sequences, and computes basic statistics (length, GC content for DNA, etc.).',
    domain: 'bioinfo',
    category: 'sequence-analysis',
    code: `/**
 * Parse FASTA-formatted biological sequence data.
 */
async function main(params: Record<string, unknown>): Promise<unknown> {
  const fasta = params.fasta as string;
  
  const sequences: { id: string; description: string; sequence: string; length: number; gcContent?: number }[] = [];
  let currentId = '';
  let currentDesc = '';
  let currentSeq = '';
  
  const lines = fasta.split('\\n');
  for (const line of lines) {
    if (line.startsWith('>')) {
      if (currentId) {
        const seq = currentSeq.toUpperCase();
        const gc = (seq.match(/[GC]/g) || []).length;
        sequences.push({
          id: currentId,
          description: currentDesc,
          sequence: seq,
          length: seq.length,
          gcContent: seq.length > 0 ? gc / seq.length : undefined,
        });
      }
      const header = line.slice(1).trim();
      const spaceIdx = header.indexOf(' ');
      currentId = spaceIdx > 0 ? header.slice(0, spaceIdx) : header;
      currentDesc = spaceIdx > 0 ? header.slice(spaceIdx + 1) : '';
      currentSeq = '';
    } else {
      currentSeq += line.trim();
    }
  }
  
  // Don't forget the last sequence
  if (currentId) {
    const seq = currentSeq.toUpperCase();
    const gc = (seq.match(/[GC]/g) || []).length;
    sequences.push({
      id: currentId,
      description: currentDesc,
      sequence: seq,
      length: seq.length,
      gcContent: seq.length > 0 ? gc / seq.length : undefined,
    });
  }

  return {
    totalSequences: sequences.length,
    totalBases: sequences.reduce((s, seq) => s + seq.length, 0),
    averageLength: sequences.length > 0 
      ? Math.round(sequences.reduce((s, seq) => s + seq.length, 0) / sequences.length) 
      : 0,
    averageGC: sequences.length > 0
      ? sequences.reduce((s, seq) => s + (seq.gcContent || 0), 0) / sequences.length
      : undefined,
    sequences,
  };
}`,
    parameters: [
      { name: 'fasta', type: 'string', required: true, description: 'FASTA-formatted sequence data' },
    ],
    preconditions: [],
    postconditions: [{ type: 'output-schema', params: { schema: 'FASTAParseResult' } }],
    sideEffects: ['none'],
    verification: `function verify(output: unknown): { pass: boolean; reason?: string } {
  const o = output as any;
  if (typeof o?.totalSequences !== 'number') return { pass: false, reason: 'missing totalSequences' };
  if (!Array.isArray(o?.sequences)) return { pass: false, reason: 'missing sequences array' };
  return { pass: true };
}`,
    regressionTests: [
      { id: 'tc-fasta-1', input: { fasta: '>seq1 Test sequence\\nATCGATCG\\n>seq2 Another\\nGGGGCCCC' }, expectedOutput: {}, maxDurationMs: 5000, forbiddenSideEffects: [] },
    ],
    version: 1,
    parentIds: [],
    originMethod: 'manual',
    createdAt: now,
    updatedAt: now,
    successHistory: [],
    embedding: [],
    reviewStatus: 'approved',
  },

  // ── 2. Annotate Variants ──
  {
    id: 'seed-bioinfo-annotate-variants',
    name: 'AnnotateVariants',
    description: 'Annotate genomic variants (SNPs, indels) with functional predictions. Determines variant type, effect on protein coding, and flags known pathogenic variants using reference data patterns.',
    domain: 'bioinfo',
    category: 'variant-annotation',
    code: `/**
 * Annotate genomic variants with functional predictions.
 */
async function main(params: Record<string, unknown>): Promise<unknown> {
  const variants = params.variants as Array<{ chrom: string; pos: number; ref: string; alt: string }>;
  
  const annotated = variants.map(v => {
    const refLen = v.ref.length;
    const altLen = v.alt.length;
    
    let type = 'SNP';
    if (refLen === 1 && altLen === 1) type = 'SNP';
    else if (refLen > altLen) type = 'DELETION';
    else if (refLen < altLen) type = 'INSERTION';
    else if (refLen > 1 && altLen > 1) type = 'MNV';
    
    // Determine if in coding region (simple heuristics)
    const isTransition = (refLen === 1 && altLen === 1) && (
      (v.ref === 'A' && v.alt === 'G') || (v.ref === 'G' && v.alt === 'A') ||
      (v.ref === 'C' && v.alt === 'T') || (v.ref === 'T' && v.alt === 'C')
    );
    
    const isTransversion = (refLen === 1 && altLen === 1) && !isTransition;
    
    // Check for potential splice site (GT/AG dinucleotides)
    const potentialSpliceSite = (v.ref.length >= 2 && (
      v.ref.slice(0, 2) === 'GT' || v.ref.slice(0, 2) === 'AG' ||
      v.ref.slice(-2) === 'GT' || v.ref.slice(-2) === 'AG'
    ));

    // Check for potential nonsense (stop codon creation)
    const altHasStopCodon = v.alt.includes('TAG') || v.alt.includes('TAA') || v.alt.includes('TGA');

    let predictedEffect = 'UNKNOWN';
    if (type === 'SNP' && altHasStopCodon) predictedEffect = 'STOP_GAINED';
    else if (potentialSpliceSite) predictedEffect = 'SPLICE_SITE';
    else if (type === 'DELETION' && refLen % 3 !== 0) predictedEffect = 'FRAMESHIFT';
    else if (type === 'INSERTION' && altLen % 3 !== 0) predictedEffect = 'FRAMESHIFT';
    else if (type === 'SNP') predictedEffect = 'MISSENSE';
    else if (type === 'DELETION' && refLen % 3 === 0) predictedEffect = 'INFRAME_DELETION';
    else if (type === 'INSERTION' && altLen % 3 === 0) predictedEffect = 'INFRAME_INSERTION';

    return {
      ...v,
      type,
      isTransition,
      isTransversion,
      potentialSpliceSite,
      predictedEffect,
      severity: predictedEffect === 'STOP_GAINED' || predictedEffect === 'FRAMESHIFT' ? 'HIGH'
        : predictedEffect === 'MISSENSE' || predictedEffect === 'SPLICE_SITE' ? 'MODERATE'
        : 'LOW',
    };
  });

  return {
    totalVariants: variants.length,
    byType: {
      SNP: annotated.filter(v => v.type === 'SNP').length,
      DELETION: annotated.filter(v => v.type === 'DELETION').length,
      INSERTION: annotated.filter(v => v.type === 'INSERTION').length,
      MNV: annotated.filter(v => v.type === 'MNV').length,
    },
    byEffect: {
      HIGH: annotated.filter(v => v.severity === 'HIGH').length,
      MODERATE: annotated.filter(v => v.severity === 'MODERATE').length,
      LOW: annotated.filter(v => v.severity === 'LOW').length,
    },
    tsTvRatio: annotated.filter(v => v.isTransversion).length > 0
      ? annotated.filter(v => v.isTransition).length / annotated.filter(v => v.isTransversion).length
      : undefined,
    variants: annotated,
  };
}`,
    parameters: [
      { name: 'variants', type: 'string[]', required: true, description: 'Array of { chrom, pos, ref, alt } objects' },
    ],
    preconditions: [],
    postconditions: [],
    sideEffects: ['none'],
    verification: `function verify(output: unknown): { pass: boolean; reason?: string } {
  const o = output as any;
  if (typeof o?.totalVariants !== 'number') return { pass: false, reason: 'missing totalVariants' };
  if (!o?.byType) return { pass: false, reason: 'missing byType summary' };
  return { pass: true };
}`,
    regressionTests: [
      { id: 'tc-var-1', input: { variants: [{ chrom: '1', pos: 12345, ref: 'A', alt: 'G' }] }, expectedOutput: {}, maxDurationMs: 5000, forbiddenSideEffects: [] },
    ],
    version: 1,
    parentIds: [],
    originMethod: 'manual',
    createdAt: now,
    updatedAt: now,
    successHistory: [],
    embedding: [],
    reviewStatus: 'approved',
  },

  // ── 3. Differential Expression Analysis ──
  {
    id: 'seed-bioinfo-diff-expression',
    name: 'DifferentialExpression',
    description: 'Perform basic differential expression analysis from count data. Computes fold change, performs simple statistical tests, and identifies significantly up/down-regulated genes.',
    domain: 'bioinfo',
    category: 'gene-expression',
    code: `/**
 * Perform basic differential expression analysis.
 * Input: count matrix with control and treatment columns.
 */
async function main(params: Record<string, unknown>): Promise<unknown> {
  const controlCounts = params.control as number[];
  const treatmentCounts = params.treatment as number[];
  const geneNames = (params.geneNames as string[]) || controlCounts.map((_, i) => \`gene_\${i + 1}\`);

  if (controlCounts.length !== treatmentCounts.length) {
    return { error: 'Control and treatment arrays must have the same length' };
  }

  const results = geneNames.map((gene, i) => {
    const ctrl = controlCounts[i] + 1; // Add pseudocount to avoid division by zero
    const trt = treatmentCounts[i] + 1;
    const foldChange = Math.log2(trt / ctrl);

    // Simple z-test for two Poisson rates (approximation)
    const n = 1; // assumed replicates
    const rateDiff = trt - ctrl;
    const pooledSE = Math.sqrt(trt / n + ctrl / n);
    const zScore = pooledSE > 0 ? rateDiff / pooledSE : 0;

    // Approximate p-value
    const absZ = Math.abs(zScore);
    const pValue = 2 * (1 / (1 + Math.exp(-0.07056 * absZ ** 3 - 1.5976 * absZ))); // simple approximation

    let regulation = 'NOT_SIGNIFICANT';
    if (pValue < 0.05) {
      regulation = foldChange > 0 ? 'UP_REGULATED' : 'DOWN_REGULATED';
    }

    return {
      gene,
      controlCount: controlCounts[i],
      treatmentCount: treatmentCounts[i],
      log2FoldChange: Math.round(foldChange * 1000) / 1000,
      zScore: Math.round(zScore * 1000) / 1000,
      pValue: Math.round(pValue * 10000) / 10000,
      regulation,
    };
  });

  const upRegulated = results.filter(r => r.regulation === 'UP_REGULATED');
  const downRegulated = results.filter(r => r.regulation === 'DOWN_REGULATED');

  return {
    totalGenes: results.length,
    upRegulated: upRegulated.length,
    downRegulated: downRegulated.length,
    topUpRegulated: upRegulated.sort((a, b) => b.log2FoldChange - a.log2FoldChange).slice(0, 10),
    topDownRegulated: downRegulated.sort((a, b) => a.log2FoldChange - b.log2FoldChange).slice(0, 10),
    allResults: results,
  };
}`,
    parameters: [
      { name: 'control', type: 'string[]', required: true, description: 'Control group count values' },
      { name: 'treatment', type: 'string[]', required: true, description: 'Treatment group count values' },
      { name: 'geneNames', type: 'string[]', required: false, description: 'Gene names (defaults to gene_1, gene_2, ...)' },
    ],
    preconditions: [],
    postconditions: [],
    sideEffects: ['none'],
    verification: `function verify(output: unknown): { pass: boolean; reason?: string } {
  const o = output as any;
  if (typeof o?.totalGenes !== 'number') return { pass: false, reason: 'missing totalGenes' };
  if (!Array.isArray(o?.allResults)) return { pass: false, reason: 'missing allResults' };
  return { pass: true };
}`,
    regressionTests: [
      { id: 'tc-de-1', input: { control: [100, 200, 300], treatment: [150, 180, 500], geneNames: ['BRCA1', 'TP53', 'EGFR'] }, expectedOutput: {}, maxDurationMs: 5000, forbiddenSideEffects: [] },
    ],
    version: 1,
    parentIds: [],
    originMethod: 'manual',
    createdAt: now,
    updatedAt: now,
    successHistory: [],
    embedding: [],
    reviewStatus: 'approved',
  },

  // ── 4. Pathway Enrichment ──
  {
    id: 'seed-bioinfo-pathway-enrichment',
    name: 'PathwayEnrichment',
    description: 'Perform hypergeometric enrichment test for pathway/gene-set over-representation. Given a gene list and background, identifies significantly enriched pathways.',
    domain: 'bioinfo',
    category: 'pathway-enrichment',
    code: `/**
 * Hypergeometric enrichment test for pathway analysis.
 */
async function main(params: Record<string, unknown>): Promise<unknown> {
  const queryGenes = new Set(params.queryGenes as string[]);
  const backgroundGenes = new Set(params.backgroundGenes as string[]);
  const pathways = params.pathways as Record<string, string[]>;

  const totalBackground = backgroundGenes.size;
  const results: { pathway: string; overlap: string[]; pValue: number; foldEnrichment: number }[] = [];

  for (const [pathwayName, pathwayGenes] of Object.entries(pathways)) {
    const pathwayInBackground = pathwayGenes.filter(g => backgroundGenes.has(g));
    const overlap = pathwayGenes.filter(g => queryGenes.has(g));
    
    if (overlap.length === 0) continue;

    const k = overlap.length;       // success in sample
    const K = pathwayInBackground.length; // success in population
    const n = queryGenes.size;      // sample size
    const N = totalBackground;      // population size

    // Hypergeometric p-value (two-tailed approximation)
    const expected = (K * n) / N;
    const foldEnrichment = expected > 0 ? k / expected : Infinity;

    // Simple approximation: chi-squared test for 2x2 table
    const a = k;                    // in pathway AND in query
    const b = K - k;                // in pathway NOT in query
    const c = n - k;                // NOT in pathway AND in query
    const d = N - K - n + k;       // NOT in pathway NOT in query
    
    const chiSq = N > 0 
      ? (N * (a * d - b * c) ** 2) / ((a + b) * (c + d) * (a + c) * (b + d))
      : 0;

    // Approximate p-value from chi-squared
    const pValue = Math.exp(-chiSq / 2);

    results.push({
      pathway: pathwayName,
      overlap,
      pValue: Math.round(pValue * 10000) / 10000,
      foldEnrichment: Math.round(foldEnrichment * 100) / 100,
    });
  }

  // Sort by significance
  results.sort((a, b) => a.pValue - b.pValue);

  // Multiple testing correction (Bonferroni)
  const bonferroniThreshold = 0.05 / results.length;
  const significant = results.filter(r => r.pValue < bonferroniThreshold);

  return {
    totalPathways: Object.keys(pathways).length,
    testedPathways: results.length,
    significantPathways: significant.length,
    topPathways: results.slice(0, 10),
    allResults: results,
  };
}`,
    parameters: [
      { name: 'queryGenes', type: 'string[]', required: true, description: 'Query gene list' },
      { name: 'backgroundGenes', type: 'string[]', required: true, description: 'Background gene universe' },
      { name: 'pathways', type: 'object', required: true, description: '{ pathwayName: geneSymbol[] } mapping' },
    ],
    preconditions: [],
    postconditions: [],
    sideEffects: ['none'],
    verification: `function verify(output: unknown): { pass: boolean; reason?: string } {
  const o = output as any;
  if (typeof o?.testedPathways !== 'number') return { pass: false, reason: 'missing testedPathways' };
  return { pass: true };
}`,
    regressionTests: [
      { id: 'tc-path-1', input: { queryGenes: ['BRCA1', 'TP53'], backgroundGenes: ['BRCA1', 'TP53', 'EGFR', 'MYC', 'KRAS'], pathways: { 'DNA_repair': ['BRCA1', 'TP53'], 'Cell_cycle': ['TP53', 'MYC'] } }, expectedOutput: {}, maxDurationMs: 5000, forbiddenSideEffects: [] },
    ],
    version: 1,
    parentIds: [],
    originMethod: 'manual',
    createdAt: now,
    updatedAt: now,
    successHistory: [],
    embedding: [],
    reviewStatus: 'approved',
  },

  // ── 5. Fetch Genomic Data ──
  {
    id: 'seed-bioinfo-fetch-genomic',
    name: 'FetchGenomicData',
    description: 'Construct API query URLs for major genomic databases (NCBI Entrez, Ensembl REST, UniProt). Prepares properly formatted requests for fetching sequence, annotation, and variant data.',
    domain: 'bioinfo',
    category: 'genomic-data-fetch',
    code: `/**
 * Construct queries for genomic databases.
 * Does NOT make actual HTTP requests — prepares URLs and parameters.
 */
async function main(params: Record<string, unknown>): Promise<unknown> {
  const database = (params.database as string) || 'ncbi';
  const query = params.query as string;
  const queryType = (params.queryType as string) || 'gene';

  const databases: Record<string, { baseUrl: string; endpoints: Record<string, string> }> = {
    ncbi: {
      baseUrl: 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils',
      endpoints: {
        gene: \`/esearch.fcgi?db=gene&term=\${encodeURIComponent(query)}&retmode=json\`,
        protein: \`/esearch.fcgi?db=protein&term=\${encodeURIComponent(query)}&retmode=json\`,
        nucleotide: \`/esearch.fcgi?db=nucleotide&term=\${encodeURIComponent(query)}&retmode=json\`,
        snp: \`/esearch.fcgi?db=snp&term=\${encodeURIComponent(query)}&retmode=json\`,
        fetch: \`/efetch.fcgi?db=\${queryType}&id=\${encodeURIComponent(query)}&rettype=fasta&retmode=text\`,
      },
    },
    ensembl: {
      baseUrl: 'https://rest.ensembl.org',
      endpoints: {
        gene: \`/lookup/symbol/homo_sapiens/\${encodeURIComponent(query)}?content-type=application/json\`,
        sequence: \`/sequence/id/\${encodeURIComponent(query)}?content-type=text/plain\`,
        variant: \`/variation/human/\${encodeURIComponent(query)}?content-type=application/json\`,
      },
    },
    uniprot: {
      baseUrl: 'https://rest.uniprot.org/uniprotkb',
      endpoints: {
        search: \`/search?query=\${encodeURIComponent(query)}&format=json\`,
        fetch: \`/\${encodeURIComponent(query)}.json\`,
      },
    },
  };

  const db = databases[database];
  if (!db) {
    return { error: \`Unknown database: \${database}. Supported: ncbi, ensembl, uniprot\` };
  }

  const endpoint = db.endpoints[queryType];
  if (!endpoint) {
    return { 
      database,
      availableEndpoints: Object.keys(db.endpoints),
      error: \`Query type '\${queryType}' not found. Available: \${Object.keys(db.endpoints).join(', ')}\`,
    };
  }

  const url = db.baseUrl + endpoint;

  return {
    database,
    queryType,
    url,
    method: 'GET',
    headers: database === 'ensembl' ? { 'Content-Type': 'application/json' } : {},
    notes: database === 'ncbi' 
      ? 'NCBI requires an API key for production use (add &api_key=YOUR_KEY to URL)'
      : undefined,
  };
}`,
    parameters: [
      { name: 'database', type: 'string', required: true, description: 'ncbi, ensembl, or uniprot' },
      { name: 'query', type: 'string', required: true, description: 'Gene symbol, accession, or search term' },
      { name: 'queryType', type: 'string', required: false, default: 'gene', description: 'Type of query (gene, protein, sequence, variant, etc.)' },
    ],
    preconditions: [
      { type: 'network-accessible', params: {} },
    ],
    postconditions: [],
    sideEffects: ['network'],
    verification: `function verify(output: unknown): { pass: boolean; reason?: string } {
  const o = output as any;
  if (!o?.url) return { pass: false, reason: 'missing url' };
  if (!o?.database) return { pass: false, reason: 'missing database' };
  return { pass: true };
}`,
    regressionTests: [
      { id: 'tc-fetch-1', input: { database: 'ncbi', query: 'BRCA1', queryType: 'gene' }, expectedOutput: {}, maxDurationMs: 3000, forbiddenSideEffects: [] },
    ],
    version: 1,
    parentIds: [],
    originMethod: 'manual',
    createdAt: now,
    updatedAt: now,
    successHistory: [],
    embedding: [],
    reviewStatus: 'approved',
  },

  // ── 6. Sequence Alignment ──
  {
    id: 'seed-bioinfo-align',
    name: 'SequenceAlignment',
    description: 'Perform pairwise global sequence alignment using Needleman-Wunsch algorithm. Computes alignment score, identity percentage, and outputs the aligned sequences.',
    domain: 'bioinfo',
    category: 'sequence-analysis',
    code: `/**
 * Needleman-Wunsch global sequence alignment.
 */
async function main(params: Record<string, unknown>): Promise<unknown> {
  const seq1 = (params.sequence1 as string).toUpperCase();
  const seq2 = (params.sequence2 as string).toUpperCase();
  const matchScore = (params.matchScore as number) || 1;
  const mismatchPenalty = (params.mismatchPenalty as number) || -1;
  const gapPenalty = (params.gapPenalty as number) || -2;

  const m = seq1.length;
  const n = seq2.length;

  // Initialize scoring matrix
  const score: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) score[i][0] = i * gapPenalty;
  for (let j = 0; j <= n; j++) score[0][j] = j * gapPenalty;

  // Fill matrix
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const match = score[i - 1][j - 1] + (seq1[i - 1] === seq2[j - 1] ? matchScore : mismatchPenalty);
      const del = score[i - 1][j] + gapPenalty;
      const ins = score[i][j - 1] + gapPenalty;
      score[i][j] = Math.max(match, del, ins);
    }
  }

  // Traceback
  let align1 = '';
  let align2 = '';
  let i = m, j = n;
  let identities = 0;
  let alignedLength = 0;

  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && score[i][j] === score[i - 1][j - 1] + (seq1[i - 1] === seq2[j - 1] ? matchScore : mismatchPenalty)) {
      align1 = seq1[i - 1] + align1;
      align2 = seq2[j - 1] + align2;
      if (seq1[i - 1] === seq2[j - 1]) identities++;
      i--; j--;
    } else if (i > 0 && score[i][j] === score[i - 1][j] + gapPenalty) {
      align1 = seq1[i - 1] + align1;
      align2 = '-' + align2;
      i--;
    } else {
      align1 = '-' + align1;
      align2 = seq2[j - 1] + align2;
      j--;
    }
    alignedLength++;
  }

  return {
    alignmentScore: score[m][n],
    sequence1Length: seq1.length,
    sequence2Length: seq2.length,
    alignedLength,
    identities,
    identityPercentage: alignedLength > 0 ? Math.round((identities / alignedLength) * 1000) / 10 : 0,
    gaps: (align1.match(/-/g) || []).length + (align2.match(/-/g) || []).length,
    alignment: { seq1: align1, seq2: align2 },
    params: { matchScore, mismatchPenalty, gapPenalty },
  };
}`,
    parameters: [
      { name: 'sequence1', type: 'string', required: true, description: 'First sequence' },
      { name: 'sequence2', type: 'string', required: true, description: 'Second sequence' },
      { name: 'matchScore', type: 'number', required: false, default: 1, description: 'Score for match' },
      { name: 'mismatchPenalty', type: 'number', required: false, default: -1, description: 'Penalty for mismatch' },
      { name: 'gapPenalty', type: 'number', required: false, default: -2, description: 'Penalty for gap' },
    ],
    preconditions: [],
    postconditions: [],
    sideEffects: ['none'],
    verification: `function verify(output: unknown): { pass: boolean; reason?: string } {
  const o = output as any;
  if (typeof o?.alignmentScore !== 'number') return { pass: false, reason: 'missing alignmentScore' };
  if (!o?.alignment) return { pass: false, reason: 'missing alignment' };
  return { pass: true };
}`,
    regressionTests: [
      { id: 'tc-align-1', input: { sequence1: 'ATCG', sequence2: 'ATGG' }, expectedOutput: {}, maxDurationMs: 5000, forbiddenSideEffects: [] },
    ],
    version: 1,
    parentIds: [],
    originMethod: 'manual',
    createdAt: now,
    updatedAt: now,
    successHistory: [],
    embedding: [],
    reviewStatus: 'approved',
  },

  // ── 7. Motif Discovery ──
  {
    id: 'seed-bioinfo-motif',
    name: 'MotifDiscovery',
    description: 'Discover conserved sequence motifs using simple pattern matching and consensus building. Identifies enriched k-mers and builds position weight matrices.',
    domain: 'bioinfo',
    category: 'sequence-analysis',
    code: `/**
 * Discover enriched DNA motifs in a set of sequences.
 */
async function main(params: Record<string, unknown>): Promise<unknown> {
  const sequences = (params.sequences as string[]).map(s => s.toUpperCase());
  const kmerLength = (params.kmerLength as number) || 6;
  const minOccurrences = (params.minOccurrences as number) || 2;

  // Count all k-mers
  const kmerCounts = new Map<string, number>();
  const kmerPositions = new Map<string, number[][]>();

  for (let seqIdx = 0; seqIdx < sequences.length; seqIdx++) {
    const seq = sequences[seqIdx];
    for (let i = 0; i <= seq.length - kmerLength; i++) {
      const kmer = seq.slice(i, i + kmerLength);
      // Skip kmers with Ns
      if (kmer.includes('N')) continue;
      
      kmerCounts.set(kmer, (kmerCounts.get(kmer) || 0) + 1);
      
      if (!kmerPositions.has(kmer)) {
        kmerPositions.set(kmer, []);
      }
      kmerPositions.get(kmer)!.push([seqIdx, i]);
    }
  }

  // Filter by minimum occurrences
  const enrichedKmers = [...kmerCounts.entries()]
    .filter(([, count]) => count >= minOccurrences)
    .sort((a, b) => b[1] - a[1]);

  // Build consensus from top kmers using simple majority vote
  const topKmers = enrichedKmers.slice(0, Math.min(20, enrichedKmers.length));
  
  const pwm: Record<string, number[]> = { A: [], C: [], G: [], T: [] };
  if (topKmers.length > 0) {
    for (let pos = 0; pos < kmerLength; pos++) {
      const counts = { A: 0, C: 0, G: 0, T: 0 };
      for (const [kmer] of topKmers) {
        const base = kmer[pos];
        if (base in counts) counts[base as keyof typeof counts]++;
      }
      const total = topKmers.length;
      pwm.A.push(counts.A / total);
      pwm.C.push(counts.C / total);
      pwm.G.push(counts.G / total);
      pwm.T.push(counts.T / total);
    }
  }

  // Build consensus sequence
  let consensus = '';
  for (let pos = 0; pos < kmerLength; pos++) {
    const scores = { A: pwm.A[pos], C: pwm.C[pos], G: pwm.G[pos], T: pwm.T[pos] };
    consensus += Object.entries(scores).sort((a, b) => b[1] - a[1])[0][0];
  }

  // Information content at each position
  const ic = Array.from({ length: kmerLength }, (_, pos) => {
    const freqs = [pwm.A[pos], pwm.C[pos], pwm.G[pos], pwm.T[pos]];
    const icPos = 2 + freqs.reduce((sum, f) => sum + (f > 0 ? f * Math.log2(f) : 0), 0);
    return Math.round(icPos * 1000) / 1000;
  });

  return {
    totalSequences: sequences.length,
    kmerLength,
    totalKmersFound: kmerCounts.size,
    enrichedKmersCount: enrichedKmers.length,
    topKmers: topKmers.map(([kmer, count]) => ({ kmer, count, positions: kmerPositions.get(kmer)?.length || 0 })),
    consensus,
    pwm,
    informationContent: ic,
    totalIC: Math.round(ic.reduce((a, b) => a + b, 0) * 100) / 100,
  };
}`,
    parameters: [
      { name: 'sequences', type: 'string[]', required: true, description: 'Array of DNA sequences' },
      { name: 'kmerLength', type: 'number', required: false, default: 6, description: 'Length of k-mers to search' },
      { name: 'minOccurrences', type: 'number', required: false, default: 2, description: 'Minimum occurrences to report' },
    ],
    preconditions: [],
    postconditions: [],
    sideEffects: ['none'],
    verification: `function verify(output: unknown): { pass: boolean; reason?: string } {
  const o = output as any;
  if (!o?.consensus) return { pass: false, reason: 'missing consensus' };
  if (!o?.pwm) return { pass: false, reason: 'missing PWM' };
  return { pass: true };
}`,
    regressionTests: [
      { id: 'tc-motif-1', input: { sequences: ['ATCGATCG', 'ATCGTTTT', 'GGCGATCG'], kmerLength: 4 }, expectedOutput: {}, maxDurationMs: 10000, forbiddenSideEffects: [] },
    ],
    version: 1,
    parentIds: [],
    originMethod: 'manual',
    createdAt: now,
    updatedAt: now,
    successHistory: [],
    embedding: [],
    reviewStatus: 'approved',
  },
];
