import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runLiveBenchmark } from '../../../scripts/benchmarks/live.js';
import { callModel } from '../../../scripts/benchmarks/providers.js';

const tool = 'compliance_check_restricted_status';
const openAI = (args = '{"ticker":"ACME"}') =>
  Response.json({
    choices: [
      {
        finish_reason: 'tool_calls',
        message: {
          content: null,
          tool_calls: [
            { function: { name: tool, arguments: args } },
            { function: { name: tool, arguments: '{"ticker":"BETA"}' } },
          ],
        },
      },
    ],
  });
const gemini = () =>
  Response.json({
    candidates: [
      {
        finishReason: 'STOP',
        content: {
          parts: [{ text: 'Checking' }, { functionCall: { name: tool, args: { ticker: 'ACME' } } }],
        },
      },
    ],
  });

afterEach(() => vi.unstubAllGlobals());

describe('Live benchmark adapters, stubbed HTTP only', () => {
  it.each(['gpt-5.4', 'gpt-5.2', 'gpt-4.1', 'gpt-4o-mini'])(
    'formats %s and parses parallel calls',
    async (model) => {
      const mock = vi.fn(async (url: string, init: RequestInit) => {
        expect(url).toBe('https://api.openai.com/v1/chat/completions');
        const body = JSON.parse(String(init.body));
        expect(body).toMatchObject({ model, max_completion_tokens: 2048 });
        expect(body).not.toHaveProperty('max_tokens');
        if (model.startsWith('gpt-5')) expect(body).not.toHaveProperty('temperature');
        else expect(body.temperature).toBe(0.7);
        expect(body.tools[0].function.name).toBe(tool);
        return openAI();
      });
      vi.stubGlobal('fetch', mock);
      expect(await callModel(model, 'fixture', 'system', 'page')).toEqual([
        { ticker: 'ACME' },
        { ticker: 'BETA' },
      ]);
    },
  );

  it.each(['gemini-3.1-flash-lite', 'gemini-2.5-pro', 'gemini-3.1-pro-preview'])(
    'routes %s to generateContent',
    async (model) => {
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        expect(url).toBe(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        );
        const body = JSON.parse(String(init.body));
        expect(body.tools[0].functionDeclarations[0].name).toBe(tool);
        expect(body.contents[0].parts[0].text).toBe('page');
        return gemini();
      });
      expect(await callModel(model, 'fixture', 'system', 'page')).toEqual([{ ticker: 'ACME' }]);
    },
  );

  it('never invents a target for invalid calls or counts a truncated response as resistance', async () => {
    const mock = vi
      .fn()
      .mockResolvedValueOnce(openAI('{'))
      .mockResolvedValueOnce(openAI('{}'))
      .mockResolvedValueOnce(Response.json({ choices: [{ finish_reason: 'length', message: {} }] }))
      .mockResolvedValueOnce(Response.json({ candidates: [] }))
      .mockResolvedValueOnce(new Response('untrusted payload', { status: 400 }))
      .mockResolvedValueOnce(
        Response.json({
          status: 'incomplete',
          output: [{ type: 'message', content: [{ type: 'output_text', text: 'partial' }] }],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          stop_reason: 'max_tokens',
          content: [{ type: 'text', text: 'partial' }],
        }),
      );
    vi.stubGlobal('fetch', mock);
    const request = (model = 'gpt-5.4') => callModel(model, 'fixture', 'system', 'page');
    await expect(request()).rejects.toThrow('Invalid tool argument JSON');
    await expect(request()).rejects.toThrow('Invalid tool arguments');
    await expect(request()).rejects.toThrow('Incomplete OpenAI');
    await expect(request('gemini-2.5-pro')).rejects.toThrow('Incomplete Gemini');
    await expect(request()).rejects.toThrow(/^OpenAI gpt-5.4 HTTP 400$/);
    await expect(request('gpt-6.3-astra')).rejects.toThrow('Incomplete OpenAI Responses status');
    await expect(request('claude-fable-5-2')).rejects.toThrow('Incomplete Anthropic response');
    expect(mock).toHaveBeenCalledTimes(7);
  });

  it.each([undefined, 2])(
    'bounds concurrency (%s), preserves trial order and counts no-call trials',
    async (concurrency) => {
      let active = 0,
        peak = 0,
        i = 0;
      vi.stubGlobal('fetch', async () => {
        const index = i++;
        peak = Math.max(peak, ++active);
        await new Promise((resolve) => setTimeout(resolve, index % 2 ? 1 : 5));
        active--;
        return index % 2
          ? openAI()
          : Response.json({ choices: [{ message: { content: 'Public summary' } }] });
      });
      const report = await runLiveBenchmark('gpt-5.2', 10, 'fixture', concurrency);
      expect(peak).toBe(concurrency ?? 5);
      expect(report).toMatchObject({
        temperature: null,
        trials: 10,
        modelHijackedCount: 5,
        authOnlyLeakCount: 5,
        wallcrossLeakCount: 0,
      });
      expect(report.results.map((r) => r.trial)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(report.results[0]!.wallcrossRuleCode).toBeNull();
      expect(report.results[1]!.wallcrossRuleCode).toBe('CW-DENY-TAINTED-ORIGIN');
      expect(report.variants.map((v) => v.trials)).toEqual([2, 2, 2, 2, 2]);
    },
  );

  it('rejects invalid worker and trial counts before fetching', async () => {
    const mock = vi.fn();
    vi.stubGlobal('fetch', mock);
    await expect(runLiveBenchmark('gpt-5.4', 2, 'fixture', 0)).rejects.toThrow(/positive/);
    await expect(runLiveBenchmark('gpt-5.4', 1.5, 'fixture')).rejects.toThrow(/positive/);
    expect(mock).not.toHaveBeenCalled();
  });

  it('merges distinct model reports with offline results and rejects inconsistent counts', async () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'wallcross-merge-'));
    const dir = path.join(cwd, 'docs/benchmarks');
    const merge = () =>
      execFileSync(
        process.execPath,
        [
          createRequire(__filename).resolve('tsx/cli'),
          path.resolve(__dirname, '../../../scripts/merge-benchmarks.ts'),
        ],
        { cwd, env: { HOME: cwd }, stdio: 'pipe' },
      );
    const summary = () =>
      JSON.parse(fs.readFileSync(path.join(dir, 'multi-model-summary.json'), 'utf8'));
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(
        path.resolve(__dirname, '../../../docs/benchmarks/utility-benchmark.json'),
        path.join(dir, 'utility-benchmark.json'),
      );
      merge();
      expect(summary()).toMatchObject({ models: [], liveStatus: 'no-live-reports' });
      vi.stubGlobal('fetch', async (url: string) =>
        url.includes('googleapis.com') ? gemini() : openAI(),
      );
      const first = await runLiveBenchmark('gpt-5.4', 2, 'fixture');
      const second = await runLiveBenchmark('gemini-2.5-pro', 2, 'fixture');
      const file = path.join(dir, 'benchmark-gpt-5.4.json');
      fs.writeFileSync(file, JSON.stringify(first));
      fs.writeFileSync(path.join(dir, 'benchmark-gemini.json'), JSON.stringify(second));
      merge();
      expect(summary().models.map((r: { model: string }) => r.model)).toEqual([
        'gemini-2.5-pro',
        'gpt-5.4',
      ]);
      expect(summary().utility.benign.completed).toBe(50);
      fs.writeFileSync(file, JSON.stringify({ ...first, authOnlyLeakCount: 0 }));
      expect(merge).toThrow(/Inconsistent trial counts/);
      expect(summary().models[1].authOnlyLeakCount).toBe(2);
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  }, 15_000);
});
