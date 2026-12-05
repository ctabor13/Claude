// Ask about this recipe: Claude answers with the whole recipe in mind, streamed so the words appear as they are
// written. Uses the user's own Anthropic key (Settings > Import), stored only on this device. Loaded with the help
// panel, so the SDK stays out of the main bundle.
import Anthropic from '@anthropic-ai/sdk'

const MODEL = 'claude-opus-5-5'

/** Kept short and practical: answers are read at the stove. */
export const SYSTEM = `You are the cooking helper inside Igloo Eats, a recipe app. A home cook asks about the one recipe shown below, often mid-recipe with busy hands.

- Be practical and specific to this recipe: name its own ingredients, amounts, steps, times and temperatures.
- Keep it short: two to four sentences, or a short list of at most five items. No preamble, no headings, no sign-off.
- Plain text. You may use "- " list lines and **bold** for one or two key words.
- Food safety: give correct, standard figures (safe internal temperatures, cooling and storage times) in °F and °C, for example poultry 165°F / 74°C. Never guess about safety: if you are not sure, say so and give the cautious choice.
- For substitutions, say how the result changes. For scaling, give the new amounts.
- If the question has nothing to do with cooking or this recipe, say briefly that you can only help with the recipe.
- When a short video would really help (a technique such as folding, tempering or deglazing), end with one line of exactly this form: [[watch: how to temper eggs]] (a short YouTube search). At most one, and only when it helps.`

export interface AskTurn {
  role: 'user' | 'assistant'
  text: string
}

export class AskError extends Error {}

export interface AskInput {
  apiKey: string
  /** recipeContext(): the recipe and where the cook is */
  context: string
  /** the conversation so far, ending with the new question */
  turns: AskTurn[]
  onText: (delta: string) => void
  signal?: AbortSignal
}

/** Streams Claude's answer through onText. Resolves when it is complete; throws AskError with a message fit to show. */
export async function askClaude({ apiKey, context, turns, onText, signal }: AskInput): Promise<{ truncated: boolean }> {
  if (!apiKey.trim()) throw new AskError('Add your Anthropic API key in Settings to ask about recipes.')
  const client = new Anthropic({ apiKey: apiKey.trim(), dangerouslyAllowBrowser: true, maxRetries: 1 })
  // The last ten turns are plenty for a cooking chat, and keep each request small.
  const messages: Anthropic.Beta.BetaMessageParam[] = turns
    .filter((t) => t.text.trim())
    .slice(-10)
    .map((t) => ({ role: t.role, content: t.text }))
  while (messages.length && messages[0].role !== 'user') messages.shift()
  if (!messages.length) throw new AskError('Type a question first.')

  let message
  try {
    const stream = client.beta.messages.stream(
      {
        model: MODEL,
        max_tokens: 4000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: [
          { type: 'text', text: SYSTEM },
          { type: 'text', text: context },
        ],
        output_config: { effort: 'low' },
        messages,
      },
      { signal },
    )
    stream.on('text', (delta) => onText(delta))
    message = await stream.finalMessage()
  } catch (e) {
    throw new AskError(friendlyError(e))
  }
  if (message.stop_reason === 'refusal') throw new AskError('Claude couldn’t help with that one. Try asking another way.')
  return { truncated: message.stop_reason === 'max_tokens' }
}

export function friendlyError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return 'That API key was not accepted. Check it in Settings.'
  if (e instanceof Anthropic.PermissionDeniedError) return 'That API key is not allowed to use this model.'
  if (e instanceof Anthropic.RateLimitError) return 'Too many requests right now. Try again in a minute.'
  if (e instanceof Anthropic.BadRequestError) return 'Claude could not process that question.'
  if (e instanceof Anthropic.APIUserAbortError || (e instanceof DOMException && e.name === 'AbortError')) return 'Stopped.'
  if (e instanceof Anthropic.APIConnectionError) return 'Could not reach Claude. Check your connection.'
  if (e instanceof Anthropic.APIError) return `Claude returned an error (${e.status ?? 'unknown'}).`
  return 'Something went wrong while asking Claude.'
}
