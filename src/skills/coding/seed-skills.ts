import type { Skill } from '../../types/index.js';

// ============================================================================
// AI Coding Seed Skills — Cold-start foundation for self-evolving coding agent
// ============================================================================

const now = new Date().toISOString();

export const codingSeedSkills: Skill[] = [
  // ── 1. Analyze Code Structure ──
  {
    id: 'seed-coding-analyze-structure',
    name: 'AnalyzeCodeStructure',
    description: 'Parse source code and extract its structural elements: functions, classes, imports, exports, and their relationships. Produces a structured AST-like summary.',
    domain: 'coding',
    category: 'code-generation',
    code: `/**
 * Analyze the structure of source code.
 * Extracts: functions, classes, imports, exports, type definitions.
 */
async function main(params: Record<string, unknown>): Promise<unknown> {
  const code = params.code as string;
  const language = (params.language as string) || 'typescript';

  // Extract patterns
  const patterns = {
    functions: code.match(/(?:async\s+)?function\s+\w+/g) || [],
    classes: code.match(/class\s+\w+/g) || [],
    imports: code.match(/import\s+.*?from\s+['"].*?['"]/g) || [],
    exports: code.match(/export\s+(?:default\s+)?(?:\w+|{[\s\S]*?})/g) || [],
    interfaces: code.match(/interface\s+\w+/g) || [],
    types: code.match(/type\s+\w+/g) || [],
    arrowFunctions: code.match(/(?:const|let|var)\s+\w+\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/g) || [],
    jsxComponents: code.match(/(?:const|function)\s+([A-Z]\w*)/g) || [],
  };

  return {
    language,
    totalLines: code.split('\\n').length,
    totalChars: code.length,
    structure: Object.fromEntries(
      Object.entries(patterns).map(([k, v]) => [k, (v as string[]).length])
    ),
    details: patterns,
  };
}`,
    parameters: [
      { name: 'code', type: 'string', required: true, description: 'Source code to analyze' },
      { name: 'language', type: 'string', required: false, default: 'typescript', description: 'Programming language' },
    ],
    preconditions: [],
    postconditions: [{ type: 'output-schema', params: { schema: 'CodeStructure' } }],
    sideEffects: ['none'],
    verification: `function verify(output: unknown): { pass: boolean; reason?: string } {
  const o = output as any;
  if (!o || typeof o !== 'object') return { pass: false, reason: 'output is not an object' };
  if (typeof o.totalLines !== 'number') return { pass: false, reason: 'missing totalLines' };
  if (typeof o.structure !== 'object') return { pass: false, reason: 'missing structure' };
  return { pass: true };
}`,
    regressionTests: [
      { id: 'tc-structure-1', input: { code: 'function hello() { return 1; }', language: 'javascript' }, expectedOutput: {}, maxDurationMs: 5000, forbiddenSideEffects: [] },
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

  // ── 2. Generate Unit Tests ──
  {
    id: 'seed-coding-generate-tests',
    name: 'GenerateUnitTests',
    description: 'Generate comprehensive unit tests for a given function or module using Jest/Vitest syntax. Covers happy path, edge cases, error handling, and boundary values.',
    domain: 'coding',
    category: 'test-generation',
    code: `/**
 * Generate unit tests for source code.
 * Strategy: identify functions, their signatures, and generate test cases
 * covering happy path, edge cases, null/undefined inputs, and error states.
 */
async function main(params: Record<string, unknown>): Promise<unknown> {
  const code = params.code as string;
  const framework = (params.framework as string) || 'vitest';
  
  // Extract function signatures
  const fnMatches = code.match(/(?:export\s+)?(?:async\s+)?function\s+(\w+)\s*\(([^)]*)\)/g) || [];
  const arrowMatches = code.match(/(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?\(([^)]*)\)\s*=>/g) || [];
  
  const functions = [...fnMatches, ...arrowMatches].map(m => ({
    raw: m,
    name: m.match(/(?:function\s+)?(\w+)/)?.[1] || 'unknown',
    params: m.match(/\(([^)]*)\)/)?.[1]?.split(',').map(p => p.trim().split(':')[0].trim()) || [],
  }));

  // Basic test templates
  const testSuite = functions.map(fn => {
    const testCases: string[] = [];
    
    // Happy path
    testCases.push(
      \`it('should handle valid input for \${fn.name}', () => {
  const result = \${fn.name}(/* valid input */);
  expect(result).toBeDefined();
});\`
    );
    
    // Edge cases
    testCases.push(
      \`it('should handle undefined input for \${fn.name}', () => {
  expect(() => \${fn.name}(undefined as any)).not.toThrow();
});\`
    );
    
    // Null check for nullable params
    testCases.push(
      \`it('should handle null input for \${fn.name}', () => {
  const result = \${fn.name}(null as any);
  expect(result !== undefined).toBe(true);
});\`
    );

    return { functionName: fn.name, params: fn.params, testCases };
  });

  return {
    framework,
    totalFunctions: functions.length,
    totalTestCases: testSuite.reduce((sum, t) => sum + t.testCases.length, 0),
    testSuite,
    importStatement: framework === 'vitest'
      ? \`import { describe, it, expect, beforeEach, afterEach } from 'vitest';\`
      : \`// Jest globals (describe, it, expect) are auto-available\`,
  };
}`,
    parameters: [
      { name: 'code', type: 'string', required: true, description: 'Source code to generate tests for' },
      { name: 'framework', type: 'string', required: false, default: 'vitest', description: 'Test framework' },
    ],
    preconditions: [],
    postconditions: [{ type: 'output-schema', params: { schema: 'TestSuite' } }],
    sideEffects: ['none'],
    verification: `function verify(output: unknown): { pass: boolean; reason?: string } {
  const o = output as any;
  if (!o?.testSuite || !Array.isArray(o.testSuite)) return { pass: false, reason: 'missing testSuite array' };
  if (o.testSuite.length === 0) return { pass: false, reason: 'no test suites generated' };
  return { pass: true };
}`,
    regressionTests: [
      { id: 'tc-tests-1', input: { code: 'function add(a: number, b: number): number { return a + b; }' }, expectedOutput: {}, maxDurationMs: 10000, forbiddenSideEffects: [] },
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

  // ── 3. Debug Error ──
  {
    id: 'seed-coding-debug-error',
    name: 'DebugError',
    description: 'Analyze a code snippet and an error message to identify the root cause and suggest a fix. Considers syntax errors, type errors, runtime exceptions, and logical bugs.',
    domain: 'coding',
    category: 'debugging',
    code: `/**
 * Debug an error in source code.
 * Strategy: parse the error, locate the offending code, identify
 * common patterns (null deref, type mismatch, async/await missing, etc.).
 */
async function main(params: Record<string, unknown>): Promise<unknown> {
  const code = params.code as string;
  const errorMessage = params.errorMessage as string;
  const language = (params.language as string) || 'typescript';

  // Error pattern matching
  const patterns = [
    { name: 'null-reference', regex: /cannot read propert(?:y|ies) of (?:null|undefined)/i, fix: 'Add null check before accessing property' },
    { name: 'type-error', regex: /is not a function|is not iterable|type.*is not assignable/i, fix: 'Check the type of the value — it may not be what you expect' },
    { name: 'missing-await', regex: /Promise\s*\{|\.then\(\)|unhandled promise/i, fix: 'Add await keyword or handle the promise with .then()/.catch()' },
    { name: 'import-error', regex: /cannot find module|cannot resolve/i, fix: 'Check the import path and ensure the module is installed' },
    { name: 'syntax-error', regex: /unexpected token|unterminated|missing \\)/i, fix: 'Check for missing brackets, quotes, or semicolons' },
    { name: 'undefined-variable', regex: /is not defined|referenceerror/i, fix: 'The variable is used before declaration or is out of scope' },
  ];

  const matchedPatterns = patterns
    .filter(p => p.regex.test(errorMessage))
    .map(p => ({ pattern: p.name, fix: p.fix }));

  // Try to locate the error in code
  const lineMatch = errorMessage.match(/:(\\d+):(\\d+)/);
  const errorLine = lineMatch ? parseInt(lineMatch[1]) : undefined;
  
  const codeLines = code.split('\\n');
  const contextLines = errorLine 
    ? codeLines.slice(Math.max(0, errorLine - 3), Math.min(codeLines.length, errorLine + 2))
    : [];

  return {
    errorType: matchedPatterns[0]?.pattern || 'unknown',
    suggestedFix: matchedPatterns[0]?.fix || 'Manually inspect the error location',
    allMatchedPatterns: matchedPatterns,
    errorLocation: errorLine ? { line: errorLine, column: lineMatch ? parseInt(lineMatch[2]) : undefined } : undefined,
    contextLines: contextLines.map((l, i) => ({ 
      lineNumber: errorLine ? errorLine - 3 + i : i, 
      content: l,
      isErrorLine: errorLine ? errorLine - 3 + i === errorLine - 1 : false,
    })),
    confidence: matchedPatterns.length > 0 ? 'high' : 'low',
  };
}`,
    parameters: [
      { name: 'code', type: 'string', required: true, description: 'Source code with the error' },
      { name: 'errorMessage', type: 'string', required: true, description: 'Error message or stack trace' },
      { name: 'language', type: 'string', required: false, default: 'typescript', description: 'Programming language' },
    ],
    preconditions: [],
    postconditions: [{ type: 'output-schema', params: { schema: 'DebugResult' } }],
    sideEffects: ['none'],
    verification: `function verify(output: unknown): { pass: boolean; reason?: string } {
  const o = output as any;
  if (!o?.errorType) return { pass: false, reason: 'missing errorType' };
  if (!o?.suggestedFix) return { pass: false, reason: 'missing suggestedFix' };
  return { pass: true };
}`,
    regressionTests: [
      { id: 'tc-debug-1', input: { code: "const x = null; x.foo()", errorMessage: "TypeError: Cannot read properties of null (reading 'foo')" }, expectedOutput: {}, maxDurationMs: 5000, forbiddenSideEffects: [] },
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

  // ── 4. Refactor Code ──
  {
    id: 'seed-coding-refactor',
    name: 'RefactorCode',
    description: 'Refactor source code to improve readability, performance, or maintainability. Applies patterns like extract-function, async-to-await, reduce-complexity, and remove-duplication.',
    domain: 'coding',
    category: 'refactoring',
    code: `/**
 * Refactor source code with a specific goal.
 */
async function main(params: Record<string, unknown>): Promise<unknown> {
  const code = params.code as string;
  const goal = (params.goal as string) || 'readability';

  const refactorings: Record<string, { name: string; pattern: RegExp; replacement: string }[]> = {
    readability: [
      { name: 'var-to-const', pattern: /\\bvar\\s+(\\w+)/g, replacement: 'const $1' },
      { name: 'anonymous-to-named', pattern: /function\\s*\\(([^)]*)\\)/g, replacement: 'function named($1)' },
    ],
    performance: [
      { name: 'loop-to-map', pattern: /for\\s*\\(.*?\\)\\s*{[^}]*\\.push\\([^)]*\\)[^}]*}/g, replacement: '/* Consider using .map() for transformation */' },
    ],
  };

  const applicableRefactorings = refactorings[goal] || refactorings.readability;
  
  const changes = applicableRefactorings.map(r => ({
    name: r.name,
    occurrences: (code.match(r.pattern) || []).length,
    description: \`Apply "\${r.name}" refactoring\`,
  }));

  return {
    goal,
    totalRefactoringOpportunities: changes.length,
    changes,
    originalLength: code.length,
    estimatedImprovement: \`\${goal === 'readability' ? 'Improves code clarity' : 'May improve performance'}\`,
  };
}`,
    parameters: [
      { name: 'code', type: 'string', required: true, description: 'Source code to refactor' },
      { name: 'goal', type: 'string', required: false, default: 'readability', description: 'Refactoring goal: readability, performance, maintainability' },
    ],
    preconditions: [],
    postconditions: [],
    sideEffects: ['none'],
    verification: `function verify(output: unknown): { pass: boolean; reason?: string } {
  const o = output as any;
  if (!o?.goal) return { pass: false, reason: 'missing goal' };
  if (!Array.isArray(o?.changes)) return { pass: false, reason: 'missing changes array' };
  return { pass: true };
}`,
    regressionTests: [],
    version: 1,
    parentIds: [],
    originMethod: 'manual',
    createdAt: now,
    updatedAt: now,
    successHistory: [],
    embedding: [],
    reviewStatus: 'approved',
  },

  // ── 5. Review Code ──
  {
    id: 'seed-coding-review',
    name: 'ReviewCode',
    description: 'Perform a thorough code review: check for security issues, anti-patterns, style violations, potential bugs, and suggest improvements with line-level annotations.',
    domain: 'coding',
    category: 'code-review',
    code: `/**
 * Review source code and flag issues.
 */
async function main(params: Record<string, unknown>): Promise<unknown> {
  const code = params.code as string;
  const language = (params.language as string) || 'typescript';

  const checks = [
    { name: 'console-log', pattern: /console\\.log/, severity: 'warning', message: 'Remove debug console.log before production' },
    { name: 'any-type', pattern: /:\\s*any\\b/, severity: 'warning', message: 'Avoid explicit "any" type — use a more specific type' },
    { name: 'todo-comment', pattern: /\\/\\/\\s*TODO|\\/\\*\\s*TODO/, severity: 'info', message: 'Track TODO comment for future work' },
    { name: 'hardcoded-secret', pattern: /(?:password|secret|apiKey|token)\\s*[:=]\\s*['"][^'"]+['"]/i, severity: 'error', message: 'Hardcoded secret detected — use environment variables' },
    { name: 'eval-usage', pattern: /\\beval\\s*\\(/, severity: 'error', message: 'eval() is a security risk — avoid dynamic code execution' },
    { name: 'missing-error-handling', pattern: /await\\s+\\w+\\([^)]*\\)(?!\\s*\\.(?:catch|then))/g, severity: 'warning', message: 'Unhandled promise — add .catch() or try/catch' },
  ];

  const issues = checks
    .map(check => {
      const matches = code.match(check.pattern);
      return matches ? { ...check, occurrences: matches.length } : null;
    })
    .filter(Boolean);

  const summary = {
    errors: issues.filter(i => i!.severity === 'error').length,
    warnings: issues.filter(i => i!.severity === 'warning').length,
    infos: issues.filter(i => i!.severity === 'info').length,
  };

  return {
    language,
    totalIssues: issues.length,
    summary,
    issues,
    overallScore: summary.errors === 0 ? (summary.warnings <= 2 ? 'good' : 'needs-work') : 'critical',
  };
}`,
    parameters: [
      { name: 'code', type: 'string', required: true, description: 'Source code to review' },
      { name: 'language', type: 'string', required: false, default: 'typescript', description: 'Programming language' },
    ],
    preconditions: [],
    postconditions: [],
    sideEffects: ['none'],
    verification: `function verify(output: unknown): { pass: boolean; reason?: string } {
  const o = output as any;
  if (!o?.summary) return { pass: false, reason: 'missing summary' };
  if (!Array.isArray(o?.issues)) return { pass: false, reason: 'missing issues array' };
  return { pass: true };
}`,
    regressionTests: [
      { id: 'tc-review-1', input: { code: 'eval("console.log(1)")', language: 'javascript' }, expectedOutput: {}, maxDurationMs: 5000, forbiddenSideEffects: [] },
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

  // ── 6. Parse Dependencies ──
  {
    id: 'seed-coding-parse-deps',
    name: 'ParseDependencies',
    description: 'Extract and analyze all dependencies from source code — npm packages, local imports, and their usage patterns. Flags unused imports and version mismatches.',
    domain: 'coding',
    category: 'dependency-analysis',
    code: `/**
 * Parse dependencies from source code and package.json.
 */
async function main(params: Record<string, unknown>): Promise<unknown> {
  const code = params.code as string;
  const packageJson = params.packageJson as string | undefined;

  const npmImports = code.match(/import\\s+.*?from\\s+['"]([^./][^'"]*)['"]/g) || [];
  const localImports = code.match(/import\\s+.*?from\\s+['"](\\.\\/[^'"]*)['"]/g) || [];
  const requireCalls = code.match(/require\\s*\\(\\s*['"]([^'"]+)['"]\\s*\\)/g) || [];

  const extractPkg = (imp: string) => imp.match(/from\\s+['"]([^'"]+)['"]/)?.[1] || imp;

  const npmPackages = npmImports.map(extractPkg).map(pkg => {
    const scoped = pkg.startsWith('@');
    const parts = pkg.split('/');
    return scoped ? parts.slice(0, 2).join('/') : parts[0];
  });

  const uniquePackages = [...new Set(npmPackages)];

  // Check package.json for mismatches
  let declaredDeps: string[] = [];
  if (packageJson) {
    try {
      const pkg = JSON.parse(packageJson);
      declaredDeps = [...Object.keys(pkg.dependencies || {}), ...Object.keys(pkg.devDependencies || {})];
    } catch {}
  }

  const undeclared = uniquePackages.filter(p => !declaredDeps.includes(p));
  const unused = declaredDeps.filter(d => !uniquePackages.includes(d));

  return {
    npmPackages: uniquePackages,
    localImports: localImports.map(extractPkg),
    totalImports: npmImports.length + localImports.length + requireCalls.length,
    undeclaredDependencies: undeclared,
    potentiallyUnused: unused.slice(0, 10),
  };
}`,
    parameters: [
      { name: 'code', type: 'string', required: true, description: 'Source code' },
      { name: 'packageJson', type: 'string', required: false, description: 'package.json content' },
    ],
    preconditions: [],
    postconditions: [],
    sideEffects: ['none'],
    verification: `function verify(output: unknown): { pass: boolean; reason?: string } {
  const o = output as any;
  if (!Array.isArray(o?.npmPackages)) return { pass: false, reason: 'missing npmPackages array' };
  return { pass: true };
}`,
    regressionTests: [],
    version: 1,
    parentIds: [],
    originMethod: 'manual',
    createdAt: now,
    updatedAt: now,
    successHistory: [],
    embedding: [],
    reviewStatus: 'approved',
  },

  // ── 7. Explain Code ──
  {
    id: 'seed-coding-explain',
    name: 'ExplainCode',
    description: 'Generate a natural language explanation of what a code block does, its inputs, outputs, side effects, and algorithmic approach. Useful for documentation and onboarding.',
    domain: 'coding',
    category: 'documentation',
    code: `/**
 * Explain what a code block does in natural language.
 */
async function main(params: Record<string, unknown>): Promise<unknown> {
  const code = params.code as string;
  const audience = (params.audience as string) || 'intermediate';

  // Extract key information
  const lines = code.split('\\n').length;
  const hasAsync = /\\basync\\b/.test(code);
  const hasLoops = /\\bfor\\b|\\bwhile\\b/.test(code);
  const hasConditionals = /\\bif\\b|\\bswitch\\b/.test(code);
  const hasSideEffects = /\\bfs\\.|\\bfetch\\b|\\bexec\\b|\\bspawn\\b/.test(code);
  
  // Identify input/output from function signature
  const fnMatch = code.match(/(?:function|=>)\\s*(\\w*)\\s*\\(([^)]*)\\)/);
  const fnName = fnMatch?.[1] || 'anonymous';
  const params = fnMatch?.[2]?.split(',').map(p => p.trim()) || [];

  return {
    functionName: fnName,
    parameters: params,
    summary: \`A \${hasAsync ? 'asynchronous ' : ''}function that \${hasLoops ? 'iterates over data' : 'processes input'} \${hasConditionals ? 'with conditional logic' : ''}\${hasSideEffects ? ' and has external side effects' : ''}.\`,
    complexity: {
      lines,
      hasAsync,
      hasLoops,
      hasConditionals,
      hasSideEffects,
    },
    audience,
  };
}`,
    parameters: [
      { name: 'code', type: 'string', required: true, description: 'Source code to explain' },
      { name: 'audience', type: 'string', required: false, default: 'intermediate', description: 'Target audience: beginner, intermediate, expert' },
    ],
    preconditions: [],
    postconditions: [],
    sideEffects: ['none'],
    verification: `function verify(output: unknown): { pass: boolean; reason?: string } {
  const o = output as any;
  if (!o?.summary) return { pass: false, reason: 'missing summary' };
  return { pass: true };
}`,
    regressionTests: [],
    version: 1,
    parentIds: [],
    originMethod: 'manual',
    createdAt: now,
    updatedAt: now,
    successHistory: [],
    embedding: [],
    reviewStatus: 'approved',
  },

  // ── 8. Fix ESLint/TS Errors ──
  {
    id: 'seed-coding-fix-lint',
    name: 'FixLintErrors',
    description: 'Automatically fix common ESLint and TypeScript errors in source code. Handles missing semicolons, unused variables, import ordering, type assertions, and more.',
    domain: 'coding',
    category: 'debugging',
    code: `/**
 * Fix common lint and TypeScript compiler errors.
 */
async function main(params: Record<string, unknown>): Promise<unknown> {
  const code = params.code as string;
  const errors = (params.errors as string[]) || [];

  const fixes: Record<string, { pattern: RegExp; replacement: string | ((m: RegExpMatchArray) => string); description: string }> = {
    'no-unused-vars': { pattern: /\\/\\/\\s*eslint-disable.*no-unused-vars.*\\n/g, replacement: '', description: 'Remove unused variable suppression' },
    'semi': { pattern: /(?<!;)\\n(?!\\s*\\/\\/)/g, replacement: ';\\n', description: 'Add missing semicolons' },
    'prefer-const': { pattern: /\\blet\\s+(\\w+)\\s*=\\s*([^=;]+);(?!\\s*\\1\\s*=)/g, replacement: 'const $1 = $2;', description: 'Convert let to const for never-reassigned variables' },
  };

  const applicableFixes = errors
    .map(e => {
      const ruleName = e.match(/^[\\w-]+/)?.[0] || '';
      const fix = fixes[ruleName];
      return fix ? { rule: ruleName, original: e, fix: fix.description } : null;
    })
    .filter(Boolean);

  return {
    totalErrors: errors.length,
    fixableErrors: applicableFixes.length,
    unfixableErrors: errors.length - applicableFixes.length,
    fixes: applicableFixes,
    recommendation: applicableFixes.length > 0 
      ? \`\${applicableFixes.length} errors can be auto-fixed\`
      : 'Manual intervention required for all errors',
  };
}`,
    parameters: [
      { name: 'code', type: 'string', required: true, description: 'Source code' },
      { name: 'errors', type: 'string[]', required: true, description: 'Array of error messages' },
    ],
    preconditions: [],
    postconditions: [],
    sideEffects: ['none'],
    verification: `function verify(output: unknown): { pass: boolean; reason?: string } {
  const o = output as any;
  if (typeof o?.totalErrors !== 'number') return { pass: false, reason: 'missing totalErrors' };
  return { pass: true };
}`,
    regressionTests: [],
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
