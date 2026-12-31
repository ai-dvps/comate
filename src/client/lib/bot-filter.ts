import fuzzysort from 'fuzzysort';
import type { Bot } from '../stores/bot-store';

/**
 * Filter bots by name using fuzzy matching while preserving the original array order.
 * Empty or whitespace-only queries return the input array unchanged.
 */
export function filterBotsByName<T extends Pick<Bot, 'id' | 'name'>>(
  bots: T[],
  query: string,
): T[] {
  const trimmed = query.trim();
  if (trimmed === '') return bots;

  const results = fuzzysort.go(String(trimmed), bots, {
    key: 'name',
    limit: bots.length,
    threshold: -10000,
  });
  const matchedIds = new Set(results.map((r) => r.obj.id));
  return bots.filter((bot) => matchedIds.has(bot.id));
}
