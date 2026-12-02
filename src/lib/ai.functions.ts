/**
 * Next.js client adapter for AI Studio tools.
 * Preserves the exact function signatures of Final_tools_Marv's server functions.
 * Because this repository does not bundle an OpenAI API server backend,
 * invocations fail transparently with a clear configuration message.
 */

export async function runAiTool(_params: {
  data: { tool: string; input: string; images?: string[] };
}): Promise<{ text: string }> {
  void _params;
  throw new Error(
    "AI generation requires a server-side OPENAI_API_KEY backend, which is not configured in this environment.",
  );
}

export async function runTranscribe(_params: {
  data: { audio: string; mime: string; name: string };
}): Promise<{ text: string }> {
  void _params;
  throw new Error(
    "Speech transcription requires a server-side OPENAI_API_KEY backend, which is not configured in this environment.",
  );
}

export async function runVoiceover(_params: {
  data: { text: string; voice: string };
}): Promise<{ audio: string; type: string }> {
  void _params;
  throw new Error(
    "AI voiceover synthesis requires a server-side OPENAI_API_KEY backend, which is not configured in this environment.",
  );
}
