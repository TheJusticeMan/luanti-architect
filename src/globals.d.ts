export {};

declare global {
  interface Window {
    LUANTI_NODE_LIBRARY?: Array<{ name: string; label?: string; color?: string; internal?: boolean }>;
    LUANTI_STAIR_VARIANTS?: Record<string, string>;
    LUANTI_NODE_LIBRARY_META?: { source: string; commit: string; registeredNodes: number };
  }
}
