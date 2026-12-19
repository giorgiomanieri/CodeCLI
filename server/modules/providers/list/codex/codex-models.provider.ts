import { execFile } from 'node:child_process';
import { open, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import TOML from '@iarna/toml';

import { sessionsDb } from '@/modules/database/index.js';
import { CodexProviderAuth } from '@/modules/providers/list/codex/codex-auth.provider.js';
import { createCodexProcessEnv, resolveCodexCli } from '@/modules/providers/list/codex/codex-cli.js';
import { bedrockModelsService } from '@/modules/providers/services/bedrock-models.service.js';
import type { IProviderModels } from '@/shared/interfaces.js';
import type {
  BedrockTarget,
  ProviderCurrentActiveModel,
  ProviderModelOption,
  ProviderModelsDefinition,
} from '@/shared/types.js';
import {
  buildDefaultProviderCurrentActiveModel,
  formatBedrockGeography,
  readObjectRecord,
  readOptionalString,
} from '@/shared/utils.js';

/** Curated Codex catalog shipped as immutable CodeCLI defaults. */
export const CODEX_PREDEFINED_MODELS: ProviderModelsDefinition = {
  // Chats run the bundled `@openai/codex` CLI (or the user's own Codex when it
  // is newer), which takes model metadata from its own bundled catalog
  // (`codex debug models --bundled`), from a slug-prefix match against that
  // catalog, or (signed in to ChatGPT) from OpenAI's remote catalog; anything
  // else runs on fallback metadata. So every entry must be one of the bundled
  // catalog's exact slugs, which codex-models.test.ts checks.
  OPTIONS: [
    {
      value: 'gpt-6-astra',
      label: 'GPT-6 Astra',
      description: 'Our most capable model for complex, demanding work.',
      effort: {
        default: 'low',
        values: [
          { value: 'low' },
          { value: 'medium' },
          { value: 'high' },
          { value: 'xhigh' },
          { value: 'max' },
          { value: 'ultra' },
        ],
      },
    },
    {
      value: 'gpt-6.1-sol',
      label: 'GPT-6.1 Sol',
      description: 'Latest workhorse model for coding and everyday work.',
      effort: {
        default: 'low',
        values: [
          { value: 'low' },
          { value: 'medium' },
          { value: 'high' },
          { value: 'xhigh' },
          { value: 'max' },
          { value: 'ultra' },
        ],
      },
    },
    {
      value: 'gpt-6.1-terra',
      label: 'GPT-6.1 Terra',
      description: 'Balanced agentic coding model for everyday work.',
      effort: {
        default: 'low',
        values: [
          { value: 'low' },
          { value: 'medium' },
          { value: 'high' },
          { value: 'xhigh' },
          { value: 'max' },
          { value: 'ultra' },
        ],
      },
    },
    {
      value: 'gpt-6-sol',
      label: 'GPT-6 Sol',
      description: 'Workhorse model for coding and everyday work.',
      effort: {
        default: 'medium',
        values: [
          { value: 'low' },
          { value: 'medium' },
          { value: 'high' },
          { value: 'xhigh' },
          { value: 'max' },
          { value: 'ultra' },
        ],
      },
    },
    {
      value: 'gpt-6-luna',
      label: 'GPT-6 Luna',
      description: 'Fast and affordable model for easier tasks.',
      effort: {
        default: 'medium',
        values: [
          { value: 'low' },
          { value: 'medium' },
          { value: 'high' },
          { value: 'xhigh' },
          { value: 'max' },
        ],
      },
    },
    {
      value: 'gpt-5.6-sol',
      label: 'GPT-5.6 Sol',
      description: 'Latest frontier agentic coding model.',
      effort: {
        default: 'low',
        values: [
          { value: 'low' },
          { value: 'medium' },
          { value: 'high' },
          { value: 'xhigh' },
          { value: 'max' },
          { value: 'ultra' },
        ],
      },
    },
    {
      value: 'gpt-5.6-terra',
      label: 'GPT-5.6 Terra',
      description: 'Balanced agentic coding model for everyday work.',
      effort: {
        default: 'medium',
        values: [
          { value: 'low' },
          { value: 'medium' },
          { value: 'high' },
          { value: 'xhigh' },
          { value: 'max' },
          { value: 'ultra' },
        ],
      },
    },
    {
      value: 'gpt-5.6-luna',
      label: 'GPT-5.6 Luna',
      description: 'Fast and affordable agentic coding model.',
      effort: {
        default: 'medium',
        values: [
          { value: 'low' },
          { value: 'medium' },
          { value: 'high' },
          { value: 'xhigh' },
          { value: 'max' },
        ],
      },
    },
    {
      value: 'gpt-5.5',
      label: 'GPT-5.5',
      description: 'Frontier model for complex coding, research, and real-world work.',
      effort: {
        default: 'medium',
        values: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }, { value: 'xhigh' }],
      },
    },
  ],
  DEFAULT: 'gpt-5.6-sol',
};

const CODEX_CONFIG_PATH = path.join(os.homedir(), '.codex', 'config.toml');

const CODEX_CLI_CATALOG_TIMEOUT_MS = 30_000;
// The catalog holds each model's base instructions and runs to several hundred kilobytes.
const CODEX_CLI_CATALOG_MAX_BYTES = 64 * 1024 * 1024;

/**
 * Asks the Codex CLI for its model catalog, as parsed JSON. Under a Bedrock
 * model provider the CLI answers with the ids that provider takes. It reads
 * them from a table it ships: the answer is the same in every Region and for
 * every account, and says nothing about what Bedrock has.
 */
const readCodexCliCatalog = (): Promise<unknown> => new Promise((resolve, reject) => {
  const cli = resolveCodexCli();
  if (!cli) {
    reject(new Error('The Codex CLI is not installed.'));
    return;
  }

  const child = execFile(
    cli.executablePath,
    ['debug', 'models'],
    {
      cwd: os.homedir(),
      env: createCodexProcessEnv(cli),
      timeout: CODEX_CLI_CATALOG_TIMEOUT_MS,
      maxBuffer: CODEX_CLI_CATALOG_MAX_BYTES,
    },
    (error, stdout) => {
      if (error) {
        reject(new Error(`The Codex CLI could not list its models: ${error.message.split('\n')[0]}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error('The Codex CLI printed a model list that is not JSON.'));
      }
    },
  );
  child.stdin?.end();
});

/**
 * Maps the Codex CLI's catalog to model options, keeping the models Bedrock
 * reports as available. `availableIds` is null when Bedrock could not be
 * asked, and every model the CLI lists is then kept.
 *
 * Label and description come from the built-in catalog's row of the same
 * model, where it has one. The label of an inference profile names its
 * geography. The effort levels are the CLI's own.
 */
const buildCodexBedrockModelOptions = (
  cliCatalog: unknown,
  availableIds: Set<string> | null,
): ProviderModelOption[] => {
  const models: unknown = readObjectRecord(cliCatalog)?.models;
  const options: ProviderModelOption[] = [];
  for (const entry of Array.isArray(models) ? models : []) {
    const model = readObjectRecord(entry);
    const id = readOptionalString(model?.slug);
    if (!id || model?.visibility !== 'list' || (availableIds && !availableIds.has(id))) {
      continue;
    }

    // `openai.gpt-6-sol` and `us.openai.gpt-6-sol` are both the built-in `gpt-6-sol`.
    const vendorIndex = id.indexOf('openai.');
    const builtInId = vendorIndex === -1 ? id : id.slice(vendorIndex + 'openai.'.length);
    const builtIn = CODEX_PREDEFINED_MODELS.OPTIONS.find((option) => option.value === builtInId);
    const label = builtIn?.label ?? readOptionalString(model?.display_name) ?? id;
    const geography = formatBedrockGeography(id, 'openai');
    const description = builtIn?.description ?? readOptionalString(model?.description);
    const effortLevels: unknown = model?.supported_reasoning_levels;
    const effortValues = (Array.isArray(effortLevels) ? effortLevels : [])
      .map((level) => readOptionalString(readObjectRecord(level)?.effort))
      .filter((value): value is string => Boolean(value));
    const defaultEffort = readOptionalString(model?.default_reasoning_level);
    options.push({
      value: id,
      label: geography ? `${label} (${geography})` : label,
      ...(description ? { description } : {}),
      ...(effortValues.length > 0
        ? {
          effort: {
            ...(defaultEffort ? { default: defaultEffort } : {}),
            values: effortValues.map((value) => ({ value })),
          },
        }
        : {}),
    });
  }
  return options;
};

// The effort levels CodeCLI can pass on (the capability matrix's); newer ones the CLI names are left out.
const CODEX_EFFORT_LEVELS = new Set(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);

/**
 * The catalog the user's Codex keeps in `models_cache.json`: what OpenAI
 * offers that account now. Codex refreshes the file itself, so new models show
 * up here with no CodeCLI update. Rejects when Codex never ran signed in.
 */
const readCodexModelsCache = async (): Promise<unknown> => JSON.parse(
  await readFile(path.join(readOptionalString(process.env.CODEX_HOME) ?? path.join(os.homedir(), '.codex'), 'models_cache.json'), 'utf8'),
);

/**
 * The options of Codex's own catalog, in its order. A built-in model the
 * catalog has but hides closes the list: a chat may still run on it. Null when
 * the catalog lists nothing.
 */
const buildCodexAccountModelOptions = (catalog: unknown): ProviderModelOption[] | null => {
  const models: unknown = readObjectRecord(catalog)?.models;
  const listed: ProviderModelOption[] = [];
  const hidden: ProviderModelOption[] = [];
  for (const entry of Array.isArray(models) ? models : []) {
    const model = readObjectRecord(entry);
    const id = readOptionalString(model?.slug);
    if (!model || !id) continue;
    const builtIn = CODEX_PREDEFINED_MODELS.OPTIONS.find((option) => option.value === id);
    if (model.visibility !== 'list') {
      if (builtIn) hidden.push(builtIn);
      continue;
    }
    const levels: unknown = model.supported_reasoning_levels;
    const values = (Array.isArray(levels) ? levels : [])
      .map((level) => readOptionalString(readObjectRecord(level)?.effort))
      .filter((level): level is string => level !== undefined && CODEX_EFFORT_LEVELS.has(level));
    const defaultLevel = readOptionalString(model.default_reasoning_level);
    const description = readOptionalString(model.description);
    listed.push({
      value: id,
      // "GPT-6.3-Astra" is written as the built-in labels are.
      label: (readOptionalString(model.display_name) ?? id).replace(/^(GPT-[\d.]+)-/, '$1 '),
      ...(description ? { description } : {}),
      ...(values.length > 0
        ? {
          effort: {
            ...(defaultLevel && values.includes(defaultLevel) ? { default: defaultLevel } : {}),
            values: values.map((value) => ({ value })),
          },
        }
        : {}),
    });
  }
  return listed.length > 0 ? [...listed, ...hidden] : null;
};

/** The neighbours this adapter reads Amazon Bedrock through, replaceable in tests. */
type CodexProviderModelsDependencies = {
  readBedrockTarget?: () => Promise<BedrockTarget | null>;
  loadBedrockCatalog?: typeof bedrockModelsService.loadCatalog;
  readCliCatalog?: () => Promise<unknown>;
  readAccountCatalog?: () => Promise<unknown>;
  readConfiguredModel?: () => Promise<string | undefined>;
  /** Where a session's rollout file is, or nothing for a session not indexed yet. */
  readSessionRolloutPath?: (sessionId: string) => string | null | undefined;
};

/** The end of a rollout is read first: every response there names its model. */
const ROLLOUT_TAIL_BYTES = 256 * 1024;

/**
 * The model one rollout row names, if any: `turn_context` (each turn's
 * settings), `thread_settings_applied` (a settings change) and
 * `token_usage_record` (each response) all carry it.
 */
const readRowModel = (line: string): string | undefined => {
  // Cheap filter first: most rows are messages and tool output.
  if (!line.includes('"model"')) return undefined;
  try {
    const row = JSON.parse(line);
    const payload = row?.payload;
    if (row?.type === 'turn_context' || row?.type === 'token_usage_record') return readOptionalString(payload?.model);
    if (row?.type === 'event_msg' && payload?.type === 'thread_settings_applied') {
      return readOptionalString(payload.thread_settings?.model);
    }
  } catch {
    // The window's first line is cut, or a row is still being written.
  }
  return undefined;
};

/** The last model a run of rollout lines names. */
const readLastModel = (lines: string[]): string | undefined => {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const model = readRowModel(lines[index]);
    if (model) return model;
  }
  return undefined;
};

/** Per rollout, until the file changes: a long session is read through only once. */
// Keyed by size as well: on Windows a file Codex keeps open keeps its old mtime while it grows.
const rolloutModelCache = new Map<string, { size: number; mtimeMs: number; model: string | undefined }>();

/**
 * The model a Codex session last ran on, from its rollout file. A session
 * started as `codex -m X` runs on X whatever config.toml says, and only the
 * rollout records it. The tail usually names it; a long turn with no response
 * in the tail is read from the start. Undefined when the file is missing,
 * unreadable or has no turn yet.
 */
const readRolloutModel = async (rolloutPath: string): Promise<string | undefined> => {
  try {
    const handle = await open(rolloutPath, 'r');
    try {
      const { size, mtimeMs } = await handle.stat();
      const cached = rolloutModelCache.get(rolloutPath);
      if (cached && cached.mtimeMs === mtimeMs && cached.size === size) return cached.model;
      const length = Math.min(size, ROLLOUT_TAIL_BYTES);
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, size - length);
      let model = readLastModel(buffer.toString('utf8').split('\n'));
      if (!model && size > length) {
        model = readLastModel((await handle.readFile('utf8')).split('\n'));
      }
      rolloutModelCache.set(rolloutPath, { size, mtimeMs, model });
      return model;
    } finally {
      await handle.close();
    }
  } catch {
    return undefined;
  }
};

/** The `model` of ~/.codex/config.toml, which the CLI runs when a chat names none. */
const readCodexConfiguredModel = async (): Promise<string | undefined> => {
  try {
    const raw = await readFile(CODEX_CONFIG_PATH, 'utf8');
    return readOptionalString(readObjectRecord(TOML.parse(raw))?.model);
  } catch {
    return undefined;
  }
};

/** Provider registry model adapter for Codex predefined models and active config. */
export class CodexProviderModels implements IProviderModels {
  private readonly readBedrockTarget: () => Promise<BedrockTarget | null>;
  private readonly loadBedrockCatalog: typeof bedrockModelsService.loadCatalog;
  private readonly readCliCatalog: () => Promise<unknown>;
  private readonly readAccountCatalog: () => Promise<unknown>;
  private readonly readConfiguredModel: () => Promise<string | undefined>;
  private readonly readSessionRolloutPath: (sessionId: string) => string | null | undefined;

  constructor(dependencies: CodexProviderModelsDependencies = {}) {
    this.readBedrockTarget = dependencies.readBedrockTarget
      ?? (() => new CodexProviderAuth().readBedrockTarget());
    this.loadBedrockCatalog = dependencies.loadBedrockCatalog ?? bedrockModelsService.loadCatalog;
    this.readCliCatalog = dependencies.readCliCatalog ?? readCodexCliCatalog;
    this.readAccountCatalog = dependencies.readAccountCatalog ?? readCodexModelsCache;
    this.readConfiguredModel = dependencies.readConfiguredModel ?? readCodexConfiguredModel;
    this.readSessionRolloutPath = dependencies.readSessionRolloutPath
      ?? ((sessionId) => sessionsDb.getSessionById(sessionId)?.jsonl_path);
  }

  async getSupportedModels(): Promise<ProviderModelsDefinition> {
    return this.readCatalog(false);
  }

  /** Lists Amazon Bedrock's models again and returns the catalog built from them. */
  async refreshSupportedModels(): Promise<ProviderModelsDefinition> {
    return this.readCatalog(true);
  }

  /**
   * The catalog of the user's own Codex (the built-in one when it has none),
   * or while config.toml selects a Bedrock model
   * provider the models the CLI lists for that provider and Bedrock reports
   * as available. The built-in ids are OpenAI's own and Bedrock takes none of
   * them. They stand in only when the CLI cannot list its models at all.
   */
  private async readCatalog(refresh: boolean): Promise<ProviderModelsDefinition> {
    const target = await this.readBedrockTarget();
    if (!target) {
      const accountOptions = buildCodexAccountModelOptions(await this.readAccountCatalog().catch(() => null));
      if (!accountOptions) return CODEX_PREDEFINED_MODELS;
      const configured = await this.readConfiguredModel();
      // Codex puts the model it would pick itself first.
      return {
        OPTIONS: accountOptions,
        DEFAULT: accountOptions.find((option) => option.value === configured)?.value ?? accountOptions[0].value,
      };
    }

    const { options, source } = await this.loadBedrockCatalog({
      provider: 'codex',
      target,
      refresh,
      build: async (bedrock) => {
        const cliCatalog = await this.readCliCatalog();
        try {
          const availableIds = target.endpoint === 'mantle'
            ? await bedrock.listMantleModelIds()
            : (await bedrock.listInferenceProfiles()).map((profile) => profile.id);
          return { options: buildCodexBedrockModelOptions(cliCatalog, new Set(availableIds)) };
        } catch (error) {
          // The CLI's list still names ids its Bedrock provider takes.
          return {
            options: buildCodexBedrockModelOptions(cliCatalog, null),
            error: error instanceof Error ? error.message : String(error),
          };
        }
      },
    });
    if (!options) {
      return { ...CODEX_PREDEFINED_MODELS, BEDROCK: source };
    }

    const configuredModel = await this.readConfiguredModel();
    return {
      OPTIONS: options,
      DEFAULT: options.find((option) => option.value === configuredModel)?.value ?? options[0].value,
      BEDROCK: source,
    };
  }

  /**
   * A session's own model from its rollout (`-m` at launch, or a later
   * switch), before config.toml's `model`, which only says what a new chat
   * without a model would run on.
   */
  async getCurrentActiveModel(sessionId?: string): Promise<ProviderCurrentActiveModel> {
    const rolloutPath = sessionId?.trim() ? this.readSessionRolloutPath(sessionId.trim()) : null;
    const sessionModel = rolloutPath ? await readRolloutModel(rolloutPath) : undefined;
    if (sessionModel) return { model: sessionModel };
    const model = await this.readConfiguredModel();
    return model ? { model } : buildDefaultProviderCurrentActiveModel(await this.getSupportedModels());
  }
}
