// Creates or updates the ElevenLabs agent and its tools from the files here.
//   node voice/sync.mjs --dry       show exactly what would be sent
//   node voice/sync.mjs             read-only assistant
//   node voice/sync.mjs --actions   also drafting, sending and booking
// Needs ELEVENLABS_API_KEY in .env or .env.local. Safe to run again: it finds
// the same agent and tools by name and updates them.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const read = (f) => fs.readFileSync(path.join(here, f), 'utf8')
for (const f of ['.env.local', '.env']) {
  const p = path.join(here, '..', f)
  if (!fs.existsSync(p)) continue
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = /^(ELEVENLABS_[A-Z_]+)=["']?([^"'\n]*)/.exec(line)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2]
  }
}

const withActions = process.argv.includes('--actions')
const dry = process.argv.includes('--dry')
const brand = JSON.parse(read('brand.json'))
const set = JSON.parse(read('tools.json'))
// Fills our own words. {{today}} and friends are left for ElevenLabs, which gets
// them from the page at the start of each conversation.
const fill = (t) => t.replace(/\{\{(\w+)\}\}/g, (all, k) => (k in brand ? brand[k] : all))
// Tools carry the brand, so two businesses in one ElevenLabs account never share one.
const label = brand.agent

const toolBody = (t) => ({ tool_config: {
  type: 'client', name: t.name, description: fill(t.description),
  expects_response: true, response_timeout_secs: t.wait || 25,
  pre_tool_speech: t.speak || 'auto', execution_mode: 'immediate',
  parameters: t.parameters ? JSON.parse(fill(JSON.stringify(t.parameters))) : { type: 'object', properties: {}, required: [] },
} })

const prompt = fill(read('prompt.md').replace('{{actions}}', read(withActions ? 'actions-on.md' : 'actions-off.md').trim())).trim()
const tools = [...set.read, ...(withActions ? set.actions : [])]

const agentBody = (toolIds) => ({
  name: label,
  conversation_config: {
    agent: {
      first_message: brand.greeting, language: 'en',
      dynamic_variables: { dynamic_variable_placeholders: { today: 'Monday, January 4, 2027', now: '9:00 AM', today_iso: '2027-01-04' } },
      prompt: {
        prompt, llm: 'claude-haiku-5-5', temperature: 0, tool_ids: toolIds,
        built_in_tools: { end_call: { type: 'system', name: 'end_call', description: 'End the conversation when they say they are done.', params: { system_tool_type: 'end_call' } } },
      },
    },
    // The page stops after 60 quiet seconds. These two are the backstop.
    turn: { turn_timeout: 30, silence_end_call_timeout: 75 },
    conversation: {
      max_duration_seconds: 900,
      client_events: ['conversation_initiation_metadata', 'ping', 'audio', 'interruption', 'user_transcript', 'agent_response', 'agent_response_correction', 'client_tool_call', 'vad_score', 'client_error'],
    },
  },
  platform_settings: {
    auth: { enable_auth: true },
    // Customer details are read out in these conversations, so keep little.
    privacy: { record_voice: false, retention_days: 7, delete_audio: true },
    call_limits: { agent_concurrency_limit: 2, daily_limit: 100, bursting_enabled: false },
    overrides: { conversation_config_override: { conversation: { text_only: true } } },
  },
})

if (dry) {
  console.log(JSON.stringify({ tools: tools.map(toolBody), agent: agentBody(['<tool ids>']) }, null, 2))
  process.exit(0)
}

const key = process.env.ELEVENLABS_API_KEY
if (!key) { console.error('Add ELEVENLABS_API_KEY=... to .env first.'); process.exit(1) }

async function call(method, url, body) {
  const res = await fetch('https://api.elevenlabs.io/v1/convai' + url, {
    method, headers: { 'xi-api-key': key, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${(await res.text()).slice(0, 400)}`)
  return res.json()
}

// Find this brand's agent: the saved ID first, then an exact name.
let agentId = process.env.ELEVENLABS_AGENT_ID
if (!agentId) {
  const found = (await call('GET', `/agents?page_size=100&search=${encodeURIComponent(label)}`)).agents.filter((a) => a.name === label)
  if (found.length > 1) { console.error(`There are ${found.length} agents named "${label}". Set ELEVENLABS_AGENT_ID to the right one.`); process.exit(1) }
  agentId = found[0]?.agent_id
}
// Only tools this agent already uses are updated. Anything else in the account is left alone.
const mine = new Map()
if (agentId) {
  const ids = (await call('GET', `/agents/${agentId}`)).conversation_config.agent.prompt.tool_ids || []
  for (const id of ids) mine.set((await call('GET', `/tools/${id}`)).tool_config.name, id)
}
const ids = []
for (const t of tools) {
  const id = mine.get(t.name)
  const r = id ? await call('PATCH', `/tools/${id}`, toolBody(t)) : await call('POST', '/tools', toolBody(t))
  ids.push(r.id)
  console.log(`${id ? 'updated' : 'created'}  ${t.name}`)
}
if (agentId) await call('PATCH', `/agents/${agentId}`, agentBody(ids))
else agentId = (await call('POST', '/agents/create', agentBody(ids))).agent_id

console.log(`\n${label} is ready (${withActions ? 'with actions' : 'read-only'}).\nELEVENLABS_AGENT_ID=${agentId}`)
