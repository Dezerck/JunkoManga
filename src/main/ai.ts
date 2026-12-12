// Optional AI translation + grammar notes. Nothing here runs unless the user configures a provider.
import Anthropic from '@anthropic-ai/sdk'
import { getSecret, getSettings } from './settings'
import { tokenize } from './dict/tokenize'

export interface AiExplanation {
  natural: string
  literal: string
  grammar: string
  model: string
}

const BASE = `You help an English-speaking learner read Japanese manga. Given one line of manga dialogue (OCR text, may contain small errors),
return: a natural English translation, a literal word-by-word-ish translation, and concise grammar notes covering particles,
conjugations and set expressions that appear in the line.`
const NAMES = `\nCharacter names stay names: romanise them (e.g. 太郎 → Tarō) instead of translating their kanji. A kanji word followed by an honorific such as 兄ちゃん, さん, くん or 様 is usually a name.`
const NO_SPOILERS = `\nExplain only the given line. Do not mention or speculate about plot, characters' futures, or events outside the line (spoiler-free).`

const SCHEMA = {
  type: 'object',
  properties: {
    natural: { type: 'string', description: 'Natural English translation' },
    literal: { type: 'string', description: 'Literal translation that mirrors the Japanese structure' },
    grammar: { type: 'string', description: 'Short grammar notes, one point per line' }
  },
  required: ['natural', 'literal', 'grammar'],
  additionalProperties: false
}

// Small local models sometimes return a field as a list or an object instead of text.
const asText = (v: unknown): string =>
  v == null ? '' : typeof v === 'string' ? v
    : Array.isArray(v) ? v.map(asText).filter(Boolean).join('\n')
    : typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k}: ${asText(x)}`).join('\n')
    : String(v)

export function parseLoose(text: string): Omit<AiExplanation, 'model'> {
  const m = text.match(/\{[\s\S]*\}/)
  if (!m) throw new Error('The AI response did not contain JSON.')
  const j = JSON.parse(m[0])
  return { natural: asText(j.natural), literal: asText(j.literal), grammar: asText(j.grammar) }
}

export async function availableModels(): Promise<string[]> {
  const s = getSettings()
  if (s.aiProvider !== 'openai-compatible') throw new Error('Choose a compatible model server first.')
  const key = getSecret('aiKey')
  const res = await fetch(`${s.aiBaseUrl.trim().replace(/\/+$/, '')}/models`, {
    headers: key ? { Authorization: `Bearer ${key}` } : {},
    signal: AbortSignal.timeout(10000)
  }).catch(() => { throw new Error('Could not reach the model server. Check the server URL and try again.') })
  if (!res.ok) throw new Error(`Could not list models (HTTP ${res.status}). Check the server URL and API key, or enter the model ID manually.`)
  const json = await res.json() as { data?: { id?: string }[] }
  if (!Array.isArray(json.data)) throw new Error('This server does not provide a model list. Enter its model ID manually.')
  return [...new Set(json.data.flatMap((item) => typeof item?.id === 'string' && item.id ? [item.id] : []))].sort()
}

export async function explain(sentence: string, context: string[] = [], series = ''): Promise<AiExplanation> {
  const s = getSettings()
  // Readings of the kanji words, from our own tokenizer: small models otherwise guess unfamiliar kanji (and names) from their meaning.
  const readings = (await tokenize(sentence).catch(() => []))
    .filter((t) => /\p{Script=Han}/u.test(t.surface) && t.reading && t.reading !== t.surface)
    .map((t) => `${t.surface} = ${t.reading}`)
  const user = `${series ? `Series: ${series}\n` : ''}${readings.length ? `Readings: ${readings.join(', ')}\n` : ''}${context.length ? `Previous lines on this page (context only):\n${context.join('\n')}\n\n` : ''}Line to explain:\n${sentence}`
  if (s.aiProvider === 'none') throw new Error('No AI provider is configured. Add one in Settings > AI to get translations.')
  const SYSTEM = BASE + NAMES + (s.spoilerFree ? NO_SPOILERS : '')

  if (s.aiProvider === 'anthropic') {
    const apiKey = getSecret('aiKey')
    // Empty key: let the SDK resolve ANTHROPIC_API_KEY / `ant auth login` credentials itself.
    const client = new Anthropic(apiKey ? { apiKey } : {})
    const model = s.aiModel || 'claude-opus-5-5'
    const res = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      system: SYSTEM,
      messages: [{ role: 'user', content: user }],
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      // On a safety decline the API retries on a fallback model inside the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default'
    } as Anthropic.Beta.MessageCreateParamsNonStreaming)
    if (res.stop_reason === 'refusal') throw new Error('The model declined to explain this line.')
    const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
    return { ...parseLoose(text), model: res.model }
  }

  // OpenAI-compatible endpoint (Ollama, LM Studio, llama.cpp server, OpenRouter, ...)
  if (!s.aiModel.trim()) throw new Error('Choose a model in Settings → AI translation. Use “List server models” to see what is available.')
  const key = getSecret('aiKey')
  const base = s.aiBaseUrl.trim().replace(/\/+$/, '')
  const messages = [
    { role: 'system', content: `${SYSTEM}\nReply with only a JSON object with string keys "natural", "literal", "grammar".` },
    { role: 'user', content: user }
  ]
  // shortcut: Ollama is recognised by its default port 11434; on another port it gets the generic (slower) request.
  const ollama = /:11434(\/v1)?$/.test(base)
  const post = (think: boolean): Promise<Response> =>
    fetch(ollama ? `${base.replace(/\/v1$/, '')}/api/chat` : `${base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify(
        ollama
          ? // A small context keeps the whole model on the GPU (the model's own maximum can be 10× larger and spill to the CPU);
            // thinking off, because a reasoning model can spend the whole reply thinking and return an empty answer.
            { model: s.aiModel, messages, stream: false, format: 'json', keep_alive: '30m', ...(think ? {} : { think: false }), options: { num_ctx: 4096, temperature: 0.2 } }
          : { model: s.aiModel, messages, response_format: { type: 'json_object' }, temperature: 0.2 }
      ),
      signal: AbortSignal.timeout(180000)
    }).catch((e: Error) => {
      if (e.name === 'TimeoutError') throw new Error('The model took longer than 3 minutes to answer. It may be too large for your GPU — try a smaller model or close other GPU-heavy apps.')
      throw new Error(`Could not reach the AI endpoint at ${s.aiBaseUrl}. Is the local model server running?`)
    })
  let res = await post(false)
  // Models without a thinking mode reject `think: false`; ask again without it.
  if (ollama && res.status === 400 && /thinking/i.test(await res.clone().text())) res = await post(true)
  if (!res.ok) {
    const body = await res.text()
    if (res.status === 404 && /model.{0,200}(not found|does not exist)|model_not_found/is.test(body)) {
      throw new Error(`The server does not have “${s.aiModel}”. Open Settings → AI translation → List server models, or install this model on your server.`)
    }
    throw new Error(`AI endpoint returned HTTP ${res.status}: ${body.slice(0, 200)}`)
  }
  const json = (await res.json()) as { message?: { content?: string }; choices?: { message?: { content?: string } }[]; model?: string }
  const content = json.message?.content ?? json.choices?.[0]?.message?.content ?? ''
  if (!content.trim()) throw new Error('The model returned an empty answer. Try again, or choose a different model.')
  return { ...parseLoose(content), model: json.model ?? s.aiModel }
}
