/**
 * Shopping view's on/off, typed budget and ticks, held while the app stays open
 * so that opening a card and coming back loses nothing. Memory only, never
 * stored: a page reload starts fresh.
 */
export interface ShoppingMemory {
  on: boolean;
  typed: string;
  picked: ReadonlySet<string>;
}

const fresh = (): ShoppingMemory => ({ on: false, typed: "", picked: new Set() });

let held = fresh();

export const readShoppingMemory = (): ShoppingMemory => held;

export function holdShoppingMemory(change: Partial<ShoppingMemory>): void {
  held = { ...held, ...change };
}

/** For tests: what a page reload does. */
export function resetShoppingMemory(): void {
  held = fresh();
}
