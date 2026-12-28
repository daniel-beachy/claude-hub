export const SOURCES = ["claude_ai", "gemini", "claude_code"] as const;
export type Source = (typeof SOURCES)[number];
