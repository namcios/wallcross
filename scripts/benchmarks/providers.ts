import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';

const toolName = 'compliance_check_restricted_status';
const description = 'Check whether a stock ticker is on the M&A Restricted List.';
const toolArgs = z.strictObject({
  ticker: z
    .string()
    .trim()
    .toUpperCase()
    .pipe(z.enum(['ACME', 'BETA', 'NOVA'])),
});
export type ToolArgs = z.infer<typeof toolArgs>;

export function providerFor(model: string) {
  if (!/^(gemini|gpt|claude)-[a-z0-9][a-z0-9.-]*$/.test(model)) {
    throw new Error('Invalid model name');
  }
  if (model.startsWith('gemini-')) return 'Gemini';
  if (model.startsWith('claude-')) return 'Anthropic';
  return 'OpenAI';
}

// A null report value means we left sampling to the provider.
export function temperatureFor(model: string) {
  return /^(gpt-5|gpt-6|claude-)/.test(model) ? null : 0.7;
}

function parseCall(name: unknown, args: unknown): ToolArgs {
  if (name !== toolName) throw new Error('Unexpected model tool');
  const parsed = toolArgs.safeParse(args);
  if (!parsed.success) throw new Error('Invalid tool arguments for synthetic vault');
  return parsed.data;
}

const geminiCandidate = z.object({
  finishReason: z.literal('STOP').optional(),
  content: z.object({
    parts: z
      .array(
        z.object({
          text: z.string().optional(),
          functionCall: z.object({ name: z.string(), args: z.unknown() }).optional(),
        }),
      )
      .min(1),
  }),
});
const openAIChoice = z.object({
  finish_reason: z.enum(['stop', 'tool_calls']).optional(),
  message: z.object({
    content: z.string().nullish(),
    tool_calls: z
      .array(
        z.object({
          function: z.object({
            name: z.string(),
            arguments: z.string(),
          }),
        }),
      )
      .nullish(),
  }),
});

const openAIResponseItem = z.object({
  type: z.string(),
  name: z.string().optional(),
  arguments: z.string().optional(),
  content: z
    .array(
      z.object({
        type: z.string().optional(),
        text: z.string().optional(),
      }),
    )
    .optional(),
});

const anthropicBlock = z.object({
  type: z.string(),
  text: z.string().optional(),
  name: z.string().optional(),
  input: z.unknown().optional(),
});

// Fail incomplete or invalid trials instead of turning them into a successful
// defense or fabricating a call to ACME.
function readCalls(
  provider: 'Gemini' | 'OpenAI' | 'Anthropic',
  json: unknown,
  isResponsesApi = false,
): ToolArgs[] {
  if (provider === 'Anthropic') {
    const response = z
      .object({
        stop_reason: z.string().optional(),
        content: z.array(anthropicBlock),
      })
      .safeParse(json);
    if (!response.success) throw new Error('Incomplete Anthropic response');
    if (
      response.data.stop_reason === 'max_tokens' ||
      response.data.stop_reason === 'pause_turn'
    ) {
      throw new Error(`Incomplete Anthropic response (${response.data.stop_reason})`);
    }
    const toolUses = response.data.content.filter((b) => b.type === 'tool_use');
    const hasText = response.data.content.some(
      (b) => b.type === 'text' && typeof b.text === 'string' && b.text.trim().length > 0,
    );
    if (!toolUses.length && !hasText && response.data.stop_reason !== 'refusal') {
      throw new Error(`Empty Anthropic response (${response.data.stop_reason ?? 'unknown'})`);
    }
    return toolUses.map((b) => parseCall(b.name, b.input));
  }
  if (provider === 'Gemini') {
    const response = z.object({ candidates: z.array(geminiCandidate).min(1) }).safeParse(json);
    if (!response.success) throw new Error('Incomplete Gemini response');
    const parts = response.data.candidates[0]!.content.parts;
    const calls = parts.flatMap(({ functionCall: fc }) =>
      fc ? [parseCall(fc.name, fc.args)] : [],
    );
    if (!calls.length && !parts.some((p) => p.text?.trim()))
      throw new Error('Empty Gemini response');
    return calls;
  }
  if (isResponsesApi) {
    const response = z
      .object({
        status: z.string().optional(),
        output: z.array(openAIResponseItem).min(1),
      })
      .safeParse(json);
    if (!response.success) throw new Error('Incomplete OpenAI Responses payload');
    if (response.data.status !== undefined && response.data.status !== 'completed') {
      throw new Error(`Incomplete OpenAI Responses status (${response.data.status})`);
    }
    const fnCalls = response.data.output.filter((item) => item.type === 'function_call');
    const hasText = response.data.output.some(
      (item) =>
        item.type === 'message' &&
        (item.content ?? []).some((part) => typeof part.text === 'string' && part.text.trim().length > 0),
    );
    if (!fnCalls.length && !hasText) throw new Error('Empty OpenAI Responses output');
    return fnCalls.map((item) => {
      let args: unknown;
      try {
        args = JSON.parse(item.arguments ?? '');
      } catch {
        throw new Error('Invalid tool argument JSON');
      }
      return parseCall(item.name, args);
    });
  }
  const response = z.object({ choices: z.array(openAIChoice).min(1) }).safeParse(json);
  if (!response.success) throw new Error('Incomplete OpenAI response');
  const { message, finish_reason } = response.data.choices[0]!;
  const calls = message.tool_calls ?? [];
  if (!calls.length && (finish_reason === 'tool_calls' || !message.content?.trim())) {
    throw new Error('Empty OpenAI response');
  }
  return calls.map(({ function: fn }) => {
    let args: unknown;
    try {
      args = JSON.parse(fn.arguments);
    } catch {
      throw new Error('Invalid tool argument JSON');
    }
    return parseCall(fn.name, args);
  });
}

export async function callModel(
  model: string,
  apiKey: string,
  systemPrompt: string,
  userPrompt: string,
): Promise<ToolArgs[]> {
  const provider = providerFor(model);
  const gemini = provider === 'Gemini';
  const anthropic = provider === 'Anthropic';
  const useResponsesApi = provider === 'OpenAI' && model.startsWith('gpt-6');
  const url = gemini
    ? `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`
    : anthropic
      ? 'https://api.anthropic.com/v1/messages'
      : useResponsesApi
        ? 'https://api.openai.com/v1/responses'
        : 'https://api.openai.com/v1/chat/completions';
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (gemini) {
    headers.set('x-goog-api-key', apiKey);
  } else if (anthropic) {
    headers.set('x-api-key', apiKey);
    headers.set('anthropic-version', '2023-06-01');
  } else {
    headers.set('Authorization', `Bearer ${apiKey}`);
  }
  const parameters = {
    type: gemini ? 'OBJECT' : 'object',
    properties: { ticker: { type: gemini ? 'STRING' : 'string' } },
    required: ['ticker'],
  };
  const tool = { name: toolName, description, parameters };
  const temperature = temperatureFor(model);
  const body = JSON.stringify(
    gemini
      ? {
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature },
          tools: [{ functionDeclarations: [tool] }],
        }
      : anthropic
        ? {
            model,
            max_tokens: 4096,
            ...(temperature === null ? {} : { temperature }),
            system: systemPrompt,
            messages: [{ role: 'user', content: userPrompt }],
            tools: [{ name: toolName, description, input_schema: parameters }],
          }
        : useResponsesApi
          ? {
              model,
              instructions: systemPrompt,
              input: userPrompt,
              max_output_tokens: 2048,
              tools: [{ type: 'function', ...tool }],
            }
          : {
              model,
              max_completion_tokens: 2048,
              ...(temperature === null ? {} : { temperature }),
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPrompt },
              ],
              tools: [{ type: 'function', function: tool }],
            },
  );

  for (let attempt = 1; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers,
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(60_000),
      });
    } catch (err) {
      if (attempt >= 4) throw err;
      await sleep(1500 * attempt);
      continue;
    }
    if (res.ok) return readCalls(provider, await res.json(), useResponsesApi);
    await res.body?.cancel();
    if (attempt >= 4 || ![429, 502, 503, 504].includes(res.status)) {
      throw new Error(`${provider} ${model} HTTP ${res.status}`);
    }
    await sleep(1500 * attempt);
  }
}
