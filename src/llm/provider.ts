/**
 * LLM provider abstraction. Only reachable on bots whose profile allows AI.
 */
import { LLMProvider } from '../types';
import { GeminiProvider } from './gemini';
import { ClaudeProvider } from './claude';
import { getBotProfile } from '../bots';

export type ProviderName = 'gemini' | 'claude';

export class LLMProviderManager {
  private providers: Map<string, LLMProvider> = new Map();
  private currentProvider: string;

  constructor(defaultProvider: ProviderName = 'gemini') {
    this.currentProvider = defaultProvider;
    this.initializeProviders();
  }

  private initializeProviders(): void {
    const geminiKey = process.env.GEMINI_API_KEY;
    if (geminiKey) this.providers.set('gemini', new GeminiProvider(geminiKey));

    const claudeKey = process.env.ANTHROPIC_API_KEY;
    if (claudeKey) this.providers.set('claude', new ClaudeProvider(claudeKey));
  }

  public getProvider(name?: string): LLMProvider {
    const providerName = name || this.currentProvider;
    const provider = this.providers.get(providerName);
    if (!provider) {
      const available = Array.from(this.providers.keys());
      throw new Error(`Provider '${providerName}' not available. Available providers: ${available.join(', ')}`);
    }
    return provider;
  }

  public setCurrentProvider(name: ProviderName): void {
    if (!this.providers.has(name)) {
      throw new Error(`Provider '${name}' is not configured`);
    }
    this.currentProvider = name;
  }

  public getCurrentProvider(): string {
    return this.currentProvider;
  }

  public getAvailableProviders(): string[] {
    return Array.from(this.providers.keys());
  }

  public async generateSynopsis(bookTitle: string, context?: string, providerName?: string): Promise<string> {
    return this.getProvider(providerName).generateSynopsis(bookTitle, context);
  }
}

let providerManager: LLMProviderManager | null = null;

/**
 * Global provider manager. Throws on an AI-free bot so no code path can
 * quietly reach an LLM there.
 */
export function getProviderManager(): LLMProviderManager {
  const profile = getBotProfile();
  if (!profile.ai) {
    throw new Error(`${profile.name} runs without AI; the LLM provider is not available.`);
  }
  if (!providerManager) {
    const defaultProvider = (process.env.DEFAULT_LLM_PROVIDER as ProviderName) || 'gemini';
    providerManager = new LLMProviderManager(defaultProvider);
  }
  return providerManager;
}

/** Test hook */
export function resetProviderManager(): void {
  providerManager = null;
}
