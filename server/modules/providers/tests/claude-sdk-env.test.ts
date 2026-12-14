import assert from 'node:assert/strict';
import test from 'node:test';

import { buildClaudeSdkEnv, mapCliOptionsToSDK } from '@/modules/providers/list/claude/claude-runtime.provider.js';

// Claude Code turns the Artifact tools off for SDK-driven sessions unless
// CLAUDE_CODE_ARTIFACT is set, so a UI session would lose them mid-conversation.
test('SDK sessions opt into the Artifact tools by default', () => {
  assert.equal(buildClaudeSdkEnv({}).CLAUDE_CODE_ARTIFACT, '1');
});

test('a host CLAUDE_CODE_ARTIFACT value wins over the default', () => {
  assert.equal(buildClaudeSdkEnv({ CLAUDE_CODE_ARTIFACT: '0' }).CLAUDE_CODE_ARTIFACT, '0');
});

test('SDK sessions are labeled claudecodeui, and a host value wins', () => {
  assert.equal(buildClaudeSdkEnv({}).CLAUDE_CODE_ENTRYPOINT, 'claudecodeui');
  assert.equal(buildClaudeSdkEnv({ CLAUDE_CODE_ENTRYPOINT: 'x' }).CLAUDE_CODE_ENTRYPOINT, 'x');
});

// The user's global Claude Code hooks also load in these runs (settingSources
// has 'user'); the marker makes the CodeCLI hook stand aside so the run's own
// canUseTool answers.
test('SDK chat runs carry the CODECLI_SDK_RUN marker (and CloudCLI\'s), and a host value cannot clear it', () => {
  assert.equal(buildClaudeSdkEnv({}).CODECLI_SDK_RUN, '1');
  assert.equal(buildClaudeSdkEnv({ CODECLI_SDK_RUN: '' }).CODECLI_SDK_RUN, '1');
  assert.equal(mapCliOptionsToSDK({}).env.CODECLI_SDK_RUN, '1');
  assert.equal(buildClaudeSdkEnv({}).CLOUDCLI_SDK_RUN, '1');
  assert.equal(buildClaudeSdkEnv({ CLOUDCLI_SDK_RUN: '' }).CLOUDCLI_SDK_RUN, '1');
  assert.equal(mapCliOptionsToSDK({}).env.CLOUDCLI_SDK_RUN, '1');
});

test('host env vars are still forwarded', () => {
  assert.equal(buildClaudeSdkEnv({ ANTHROPIC_BASE_URL: 'http://proxy' }).ANTHROPIC_BASE_URL, 'http://proxy');
});
