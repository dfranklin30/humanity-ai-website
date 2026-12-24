/**
 * Kids AI Studio — what the helper can read.
 *
 * The block editors (Code Blocks, and the Robotics Lab's Code Lab) register
 * a reader for the program on screen; the Studio's chat attaches it to every
 * question so the helper answers about the child's actual blocks. One editor
 * is open at a time, so a single slot is enough.
 */
let reader: (() => string) | null = null;

export function setProgramReader(fn: (() => string) | null): void {
  reader = fn;
}

/** The program as one block per line, or undefined when no editor is open. */
export function readProgram(): string | undefined {
  try {
    const text = reader?.();
    return text && text.trim() ? text.slice(0, 6000) : undefined;
  } catch {
    return undefined;
  }
}

/** The Studio's "Ask the helper" chat, when a room with a helper is open: a block editor can send a question on the child's behalf. */
let asker: ((text: string) => void) | null = null;
export function setHelperAsker(fn: ((text: string) => void) | null): void {
  asker = fn;
}
export function askHelper(text: string): boolean {
  if (!asker) return false;
  asker(text);
  return true;
}

/** How the open editor saves to the server: the child's endpoint in the Studio, the facilitator's in the Hub. */
export type LabSaver = (body: { program?: unknown; state?: unknown }) => Promise<unknown>;
