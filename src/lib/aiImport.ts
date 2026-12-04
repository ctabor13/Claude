// Connects the add sheet's AI import seam (importRecipe.ts) to Claude (ai.ts).
// ai.ts and the Anthropic SDK are loaded only when an AI import actually runs, so they stay out of the main bundle.
import { useData } from '../store/data'
import { registerAiImport } from './importRecipe'

const apiKey = () => useData.getState().settings.aiKey?.trim() ?? ''

registerAiImport(
  async ({ text, image, sourceUrl }) => {
    const { aiExtractRecipe } = await import('./ai')
    return aiExtractRecipe({
      apiKey: apiKey(),
      text,
      images: image ? [image] : [],
      sourceUrl: sourceUrl ?? undefined,
    })
  },
  () => apiKey() !== '',
)
