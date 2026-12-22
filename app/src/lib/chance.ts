// Dice and coin (0.13): the result is an ordinary message, so every version shows it. It can be
// typed by hand too; it settles who goes first, not anything that matters.

/** A whole number from 0 to n - 1, each as likely. `n` must be small. */
export function pick(n: number, random: () => number = () => crypto.getRandomValues(new Uint32Array(1))[0]!): number {
  const limit = 2 ** 32 - (2 ** 32 % n);
  let value = random();
  while (value >= limit) value = random();
  return value % n;
}

export const rollDie = (random?: () => number) => `🎲 Rolled a ${pick(6, random) + 1} (1 to 6)`;
export const tossCoin = (random?: () => number) => `🪙 Tossed a coin: ${pick(2, random) === 0 ? "heads" : "tails"}`;
