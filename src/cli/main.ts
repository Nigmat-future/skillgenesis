#!/usr/bin/env node

import 'dotenv/config';
import * as readline from 'node:readline';
import { AgentLoop } from './agent-loop.js';
import type { ExecutionMode, SkillDomain } from '../types/index.js';

// ============================================================================
// CLI — Interactive Agent Shell with Auto/Review Mode Toggle
// ============================================================================

const BANNER = `
╔══════════════════════════════════════════════════════════╗
║         🧬 Evolving Agent — Self-Evolving Skills        ║
║     AI Coding + Bioinformatics | DeepSeek V4 Flash      ║
║     Auto/Review Mode | GRASP Gate | Self-Play | HExA    ║
╚══════════════════════════════════════════════════════════╝
`;

async function main() {
  console.log(BANNER);

  // Parse CLI args
  const args = process.argv.slice(2);
  const mode: ExecutionMode = args.includes('--auto') ? 'auto' : 'review';
  const domain: SkillDomain = args.includes('--bioinfo') ? 'bioinfo' : 'coding';

  // Create agent
  const agent = new AgentLoop({ mode, domain });

  // Handle graceful shutdown
  const shutdown = async () => {
    console.log('\n🛑 Shutting down...');
    await agent.shutdown();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  // Initialize
  try {
    await agent.start();
  } catch (err) {
    console.error('Failed to start agent:', err instanceof Error ? err.message : String(err));
    console.error('Make sure DEEPSEEK_API_KEY is set in your .env file.');
    process.exit(1);
  }

  // Interactive shell
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: `\n🧬 [${domain}] [${mode}]> `,
  });

  rl.prompt();

  rl.on('line', async (input: string) => {
    const line = input.trim();

    if (!line) {
      rl.prompt();
      return;
    }

    try {
      // ── Commands ──
      if (line.startsWith('/task ')) {
        const description = line.slice(6);
        await agent.executeTask(description);
      }
      // ── Mode switch ──
      else if (line.startsWith('/mode ')) {
        const newMode = line.slice(6).trim() as ExecutionMode;
        if (newMode === 'auto' || newMode === 'review') {
          agent.setMode(newMode);
          rl.setPrompt(`\n🧬 [${agent.getConfig().domain}] [${newMode}]> `);
        } else {
          console.log('Invalid mode. Use /mode auto or /mode review');
        }
      }
      // ── Domain switch ──
      else if (line.startsWith('/domain ')) {
        const newDomain = line.slice(8).trim() as SkillDomain;
        if (newDomain === 'coding' || newDomain === 'bioinfo') {
          agent.setDomain(newDomain);
          rl.setPrompt(`\n🧬 [${newDomain}] [${agent.getConfig().mode}]> `);
        } else {
          console.log('Invalid domain. Use /domain coding or /domain bioinfo');
        }
      }
      // ── List skills ──
      else if (line === '/skills') {
        agent.listSkills();
      }
      else if (line.startsWith('/skills ')) {
        agent.listSkills(line.slice(8).trim());
      }
      // ── Stats ──
      else if (line === '/stats') {
        agent.printStatus();
      }
      // ── Trigger evolution ──
      else if (line === '/evolve') {
        await agent.triggerSelfPlay();
      }
      // ── Trigger experiment ──
      else if (line === '/experiment') {
        await agent.triggerExperiment();
      }
      // ── Save ──
      else if (line === '/save') {
        await agent.save();
      }
      // ── Quit ──
      else if (line === '/quit' || line === '/exit' || line === '/q') {
        await shutdown();
        return;
      }
      // ── Help ──
      else if (line === '/help' || line === '/?') {
        console.log(`
Available Commands:
  /task <description>     Run a task using the skill library
  /mode auto|review       Switch between auto-approve and review mode
  /domain coding|bioinfo   Switch between coding and bioinformatics domains
  /skills [coding|bioinfo] List skills in the library
  /stats                  Show agent stats
  /evolve                 Trigger a self-play evolution cycle (5-agent adversarial loop)
  /experiment             Trigger an active experimentation cycle (HExA-style)
  /save                   Persist the skill library to disk
  /quit                   Exit

Auto mode: Skills pass through Quality Gate and auto-admit
Review mode: Skills are proposed, human reviews diff before admit
`);
      }
      // ── Unknown ──
      else {
        console.log(`Unknown command: ${line}`);
        console.log('Type /help for available commands.');
      }
    } catch (err) {
      console.error('Error:', err instanceof Error ? err.message : String(err));
    }

    rl.prompt();
  });

  rl.on('close', () => {
    shutdown();
  });
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
