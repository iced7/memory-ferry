import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import test from 'node:test'
import { VERSION } from '../src/brand.js'
import { StateStore } from '../src/state.js'
import { Vault } from '../src/vault.js'
import { testEnv, unavailableEmbedding } from './helpers.js'

const execFileAsync = promisify(execFile)

test('recall and context accept --no-semantic', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'agent-vault-cli-test-'))
  const stateHome = path.join(root, 'state')
  const vault = await Vault.init(path.join(root, 'vault'), 'CLI Test', new StateStore(stateHome), unavailableEmbedding)
  await vault.remember({ content: 'alpha command memory' })
  const env = {
    ...testEnv(),
    MEMORY_FERRY_HOME: stateHome,
    MEMORY_FERRY_EMBED: 'off',
  }
  const base = ['--import', 'tsx', 'src/cli.ts']

  const recall = await execFileAsync(process.execPath, [...base, 'recall', 'alpha', '--no-semantic', '--vault', vault.root, '--json'], { env })
  assert.match(recall.stdout, /alpha command memory/)
  const context = await execFileAsync(process.execPath, [...base, 'context', 'alpha', '--no-semantic', '--vault', vault.root], { env })
  assert.match(context.stdout, /alpha command memory/)
  const skills = await execFileAsync(process.execPath, [...base, 'skills', 'inspect', '--vault', vault.root, '--json'], { env })
  assert.match(skills.stdout, /"memory-ferry-memory"/)
  assert.match(skills.stdout, /"valid": true/)
})

test('shows English and Chinese help for the Memory Ferry CLI', async () => {
  const base = ['--import', 'tsx', 'src/cli.ts', '--help']
  const english = await execFileAsync(process.execPath, [...base, '--lang', 'en'], { env: testEnv() })
  assert.equal(english.stdout.split('\n')[0], `Memory Ferry ${VERSION}`)
  assert.match(english.stdout, /Cross-device|Local-first/)
  const chinese = await execFileAsync(process.execPath, [...base, '--lang', 'zh-CN'], { env: testEnv() })
  assert.match(chinese.stdout, /Memory Ferry · 记忆摆渡/)
  assert.match(chinese.stdout, /跨设备/)
})

test('doctor returns a machine-readable warning status and CLI reads announce partial results', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(),'memory-ferry-doctor-'));
  const state = new StateStore(path.join(root,'state'));
  const vault = await Vault.init(path.join(root,'vault'),'Doctor',state,unavailableEmbedding);
  await vault.remember({content:'Valid record'});
  await writeFile(path.join(vault.eventsPath,'broken.json'),'{');
  const env={...testEnv(),MEMORY_FERRY_HOME:state.home,MEMORY_FERRY_EMBED:'off'};
  const base=['--import','tsx','src/cli.ts'];
  await assert.rejects(execFileAsync(process.execPath,[...base,'doctor','--json'],{env}), (error:any)=>{
    assert.equal(error.code,2);
    assert.equal(JSON.parse(error.stdout).invalidEvents,1);
    return true;
  });
  const list = await execFileAsync(process.execPath,[...base,'list','--json'],{env});
  assert.equal(JSON.parse(list.stdout).length,1);
  assert.match(list.stderr,/results may be incomplete/);
});

test('agent installation waits for chat confirmation and scopes each reply to one request', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'mf-chat-'))
  const state = new StateStore(path.join(root, 'state'))
  const vault = await Vault.init(path.join(root, 'vault'), 'Chat', state, unavailableEmbedding)
  const env = { ...testEnv({ HOME: root, USERPROFILE: root }), MEMORY_FERRY_HOME: state.home }
  const run = (...args: string[]) => execFileAsync(process.execPath,
    ['--import', 'tsx', 'src/cli.ts', 'agents', 'install', '--json', ...args], { env })
  async function request(...args: string[]) {
    const error = await run(...args).then(() => assert.fail('Unexpected install'), e => e)
    assert.equal(error.code, 2, error.stderr)
    const value = JSON.parse(error.stdout)
    assert.equal(value.code, 'CLAUDE_CONFIRMATION_REQUIRED')
    assert.match(value.notice.zh, /不认同 Anthropic/)
    assert.match(value.notice.en, /opposes Anthropic/)
    assert.match(value.instructions, /explicit user confirmation/)
    assert.equal(value.vaultPath, vault.root)
    assert.ok(value.expiresAt > Date.now())
    return value.confirmationId
  }
  const batch = await request()
  await request('claude', '--confirm-claude', batch)
  const token = await request('claude', '--confirm-claude', 'true')
  const config = path.join(root, '.claude.json')
  await assert.rejects(readFile(config), { code: 'ENOENT' })
  await assert.rejects(readFile(path.join(root, '.codex', 'config.toml')), { code: 'ENOENT' })
  const result = await run('claude', '--confirm-claude', token)
  assert.equal(JSON.parse(result.stdout).installed.length, 1)
  assert.ok(JSON.parse(await readFile(config, 'utf8')).mcpServers['memory-ferry'].args.includes(vault.root))
  await request('claude', '--confirm-claude', token)
})
