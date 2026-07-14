import OpenAI from 'openai';
import type { LLMClient, LLMMessage, LLMOptions, LLMResponse } from '../types/index.js';

export class DeepSeekClient implements LLMClient {
  private client: OpenAI;
  private model: string;

  constructor(config?: { apiKey?: string; baseURL?: string; model?: string }) {
    const apiKey = config?.apiKey ?? process.env.DEEPSEEK_API_KEY;
    const baseURL = config?.baseURL ?? process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com/v1';
    this.model = config?.model ?? process.env.DEEPSEEK_MODEL ?? 'deepseek-chat';

    if (!apiKey) {
      throw new Error('DEEPSEEK_API_KEY not set. Provide it via constructor, env var, or .env file.');
    }

    this.client = new OpenAI({ apiKey, baseURL });
  }

  async complete(messages: LLMMessage[], options?: LLMOptions): Promise<LLMResponse> {
    const startTime = Date.now();

    try {
      const response = await this.client.chat.completions.create({
        model: this.model,
        messages: messages.map(m => ({
          role: m.role as 'system' | 'user' | 'assistant',
          content: m.content,
        })),
        temperature: options?.temperature ?? 0.3,
        max_tokens: options?.maxTokens ?? 4096,
        ...(options?.responseFormat === 'json_object' 
          ? { response_format: { type: 'json_object' as const } } 
          : {}),
        ...(options?.stopSequences ? { stop: options.stopSequences } : {}),
      });

      const content = response.choices[0]?.message?.content ?? '';
      const usage = response.usage;

      return {
        content,
        usage: {
          promptTokens: usage?.prompt_tokens ?? 0,
          completionTokens: usage?.completion_tokens ?? 0,
          totalTokens: usage?.total_tokens ?? 0,
        },
        model: response.model,
      };
    } catch (err) {
      const elapsed = Date.now() - startTime;
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`DeepSeek API call failed after ${elapsed}ms: ${message}`);
    }
  }

  /** Convenience: single-turn with JSON output parsing */
  async completeJSON<T>(
    systemPrompt: string,
    userPrompt: string,
    options?: LLMOptions,
  ): Promise<T> {
    const messages: LLMMessage[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ];

    const response = await this.complete(messages, {
      ...options,
      responseFormat: 'json_object',
    });

    // Extract JSON from possibly markdown-wrapped response
    const jsonMatch = response.content.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    const jsonStr = jsonMatch ? jsonMatch[1] : response.content.trim();

    try {
      return JSON.parse(jsonStr) as T;
    } catch {
      throw new Error(`Failed to parse JSON from LLM response. Raw: ${response.content.slice(0, 500)}`);
    }
  }

  /** Multi-turn conversation with JSON output */
  async completeConversationJSON<T>(
    messages: LLMMessage[],
    options?: LLMOptions,
  ): Promise<T> {
    const response = await this.complete(messages, {
      ...options,
      responseFormat: 'json_object',
    });

    const jsonMatch = response.content.match(/```(?:json)?\s*([\s\S]*?\s*)```/);
    const jsonStr = jsonMatch ? jsonMatch[1] : response.content.trim();

    try {
      return JSON.parse(jsonStr) as T;
    } catch {
      throw new Error(`Failed to parse JSON from LLM response. Raw: ${response.content.slice(0, 500)}`);
    }
  }
}
