/** What `useSlugGeneration` reports while it checks an address. */
export interface SlugGenerationState {
  isGenerating: boolean;
  generatedSlug: string;
  suggestions: string[];
  isAvailable: boolean;
  isChecking: boolean;
  error?: string;
}
