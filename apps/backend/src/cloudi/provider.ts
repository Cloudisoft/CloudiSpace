import Anthropic from '@anthropic-ai/sdk';
import { AppError } from '../lib/errors.js';

/** One conversation with a model, in the provider's own message format so
 * that reasoning and tool calls are replayed exactly as they came. */
export interface ChatSession {
  /** Sends the conversation, after adding the results of the last tool calls. */
  next(results?: ToolResult[]): Promise<ModelTurn>;
}
export interface ToolSpec {
  name: string;
  description: string;
  schema: Record<string, unknown>;
}
export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}
export interface ToolResult {
  id: string;
  content: string;
  isError: boolean;
}
export interface ModelTurn {
  text: string;
  calls: ToolCall[];
  inputTokens: number;
  outputTokens: number;
  /** Input tokens weighted by what they cost relative to the normal price. */
  billedInputTokens: number;
}
export interface ChatOptions {
  provider: 'anthropic' | 'openai';
  model: string;
  system: string;
  history: { role: 'user' | 'assistant'; text: string }[];
  tools: ToolSpec[];
  maxRetries: number;
  signal: AbortSignal;
}

const MAX_OUTPUT_TOKENS = 16_000;

export class AiError extends AppError {
  /** Tokens of a reply that was billed but could not be used. */
  usage?: Pick<ModelTurn, 'inputTokens' | 'outputTokens' | 'billedInputTokens'>;
  constructor(message: string, usage?: AiError['usage']) {
    super(502, 'AI_PROVIDER_ERROR', message);
    this.usage = usage;
  }
}

export const providerReady = (provider: ChatOptions['provider']): boolean =>
  Boolean(provider === 'anthropic' ? process.env.ANTHROPIC_API_KEY : process.env.OPENAI_API_KEY);

function anthropicSession(options: ChatOptions): ChatSession {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: options.maxRetries });
  const messages: Anthropic.MessageParam[] = options.history.map((m) => ({ role: m.role, content: m.text }));
  const tools: Anthropic.Tool[] = options.tools.map((t) => ({
    name: t.name, description: t.description, input_schema: t.schema as Anthropic.Tool.InputSchema,
  }));
  return {
    async next(results) {
      if (results) {
        messages.push({
          role: 'user',
          content: results.map((r) => ({ type: 'tool_result' as const, tool_use_id: r.id, content: r.content, is_error: r.isError })),
        });
      }
      let response: Anthropic.Message;
      try {
        response = await client.messages
          .stream(
            { model: options.model, max_tokens: MAX_OUTPUT_TOKENS, system: options.system, tools, messages, cache_control: { type: 'ephemeral' } },
            { signal: options.signal },
          )
          .finalMessage();
      } catch (error) {
        if (options.signal.aborted) throw error;
        if (error instanceof Anthropic.APIError) throw new AiError(providerMessage('Claude', error.status));
        throw new AiError('Claude could not be reached.');
      }
      messages.push({ role: 'assistant', content: response.content });
      const { usage } = response;
      const written = usage.cache_creation_input_tokens ?? 0;
      const read = usage.cache_read_input_tokens ?? 0;
      const tokens = {
        inputTokens: usage.input_tokens + written + read,
        outputTokens: usage.output_tokens,
        // Writing the prompt cache costs 1.25x the input price and reading
        // it at most 0.1x.
        billedInputTokens: usage.input_tokens + written * 1.25 + read * 0.1,
      };
      if (response.stop_reason === 'refusal') throw new AiError('The AI model declined this request.', tokens);
      if (response.stop_reason === 'max_tokens') throw new AiError('The answer became too long. Ask for a smaller part.', tokens);
      if (response.stop_reason !== 'tool_use' && response.stop_reason !== 'end_turn' && response.stop_reason !== 'stop_sequence') {
        throw new AiError('The AI model stopped before it was finished.', tokens);
      }
      return {
        text: response.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('\n').trim(),
        calls: response.stop_reason === 'tool_use'
          ? response.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, input: b.input }))
          : [],
        ...tokens,
      };
    },
  };
}

interface OpenAiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

function openAiSession(options: ChatOptions): ChatSession {
  const messages: OpenAiMessage[] = [{ role: 'system', content: options.system }, ...options.history.map((m) => ({ role: m.role, content: m.text }))];
  const tools = options.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } }));

  async function send(): Promise<Response> {
    for (let attempt = 0; ; attempt += 1) {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
        body: JSON.stringify({ model: options.model, messages, max_completion_tokens: MAX_OUTPUT_TOKENS, ...(tools.length > 0 && { tools }) }),
        signal: options.signal,
      }).catch((error: unknown) => {
        if (options.signal.aborted) throw error;
        return null;
      });
      if (response?.ok) return response;
      const temporary = !response || response.status === 429 || response.status >= 500;
      if (!temporary || attempt >= options.maxRetries) throw new AiError(response ? providerMessage('OpenAI', response.status) : 'OpenAI could not be reached.');
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
    }
  }

  return {
    async next(results) {
      for (const r of results ?? []) messages.push({ role: 'tool', tool_call_id: r.id, content: r.isError ? `Error: ${r.content}` : r.content });
      const body = (await (await send()).json()) as {
        choices: { message: OpenAiMessage & { refusal?: string | null }; finish_reason: string }[];
        usage?: { prompt_tokens: number; completion_tokens: number };
      };
      const choice = body.choices[0];
      const input = body.usage?.prompt_tokens ?? 0;
      const tokens = { inputTokens: input, outputTokens: body.usage?.completion_tokens ?? 0, billedInputTokens: input };
      if (!choice) throw new AiError('OpenAI sent an empty answer.', tokens);
      if (choice.message.refusal || choice.finish_reason === 'content_filter') throw new AiError('The AI model declined this request.', tokens);
      if (choice.finish_reason === 'length') throw new AiError('The answer became too long. Ask for a smaller part.', tokens);
      const { content, tool_calls } = choice.message;
      messages.push({ role: 'assistant', content, ...(tool_calls?.length && { tool_calls }) });
      return {
        text: (content ?? '').trim(),
        calls: (tool_calls ?? []).map((call) => {
          let args: unknown = null;
          try {
            args = JSON.parse(call.function.arguments || '{}');
          } catch {
            // Left as null, which every tool rejects with a clear message.
          }
          return { id: call.id, name: call.function.name, input: args };
        }),
        ...tokens,
      };
    },
  };
}

function providerMessage(name: string, status: number | undefined): string {
  if (status === 401 || status === 403) return `${name} rejected the API key on the server.`;
  if (status === 404) return `${name} does not know this model. Check its name in CloudiSpace settings.`;
  if (status === 429) return `${name} is limiting requests right now, or the account has no credit left.`;
  if (status === 400) return `${name} rejected the request. Check the model in CloudiSpace settings.`;
  return `${name} is having problems right now. Try again shortly.`;
}

type SessionFactory = (options: ChatOptions) => ChatSession;
let testFactory: SessionFactory | null = null;
/** Tests: play the model's part. */
export function __setChatForTests(factory: SessionFactory | null): void {
  testFactory = factory;
}

export function openChat(options: ChatOptions): ChatSession {
  if (testFactory) return testFactory(options);
  if (!providerReady(options.provider)) {
    throw new AiError(`Set ${options.provider === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY'} on the server to use this model.`);
  }
  return options.provider === 'anthropic' ? anthropicSession(options) : openAiSession(options);
}
