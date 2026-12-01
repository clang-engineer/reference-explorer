// Repository identity is derived from explicit official GitHub links, not tool names.
export function repositoryId(tool) {
  for (const link of tool.official || []) {
    const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/?(?:[?#].*)?$/i.exec(link.url || '');
    if (match) return match[1].replace(/\.git$/i, '').toLowerCase();
  }
  return '';
}
export function attachRepositoryMetrics(model, snapshot) {
  const index = new Map();
  for (const category of snapshot?.categories || []) {
    if (category.source !== 'github') continue;
    for (const item of category.items || []) {
      if (typeof item.id !== 'string' || !Number.isFinite(item.stars) || item.stars < 0) continue;
      const key = item.id.toLowerCase();
      if (!index.has(key) || (item.pushedAt || '') > (index.get(key).pushedAt || '')) index.set(key, item);
    }
  }
  for (const tool of model.tools.values()) {
    const repo = repositoryId(tool), item = index.get(repo);
    if (item) tool.repositoryMetrics = { repo, stars: item.stars, pushedAt: item.pushedAt || null, createdAt: item.createdAt || null, periods: item.periods || {}, snapshotAt: snapshot.updatedAt || null };
  }
  return model;
}
export function compactStars(value) {
  if (value < 1000) return String(value);
  return (value / (value >= 1000000 ? 1000000 : 1000)).toFixed(1).replace(/\.0$/, '') + (value >= 1000000 ? 'm' : 'k');
}
export function dateLabel(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) ? value.slice(0, 10) : '';
}
export const githubPath = 'M12 .75a11.25 11.25 0 0 0-3.56 21.92c.56.1.77-.24.77-.54v-2.1c-3.13.68-3.79-1.33-3.79-1.33-.51-1.3-1.25-1.65-1.25-1.65-1.02-.7.08-.69.08-.69 1.13.08 1.73 1.16 1.73 1.16 1 1.72 2.63 1.22 3.27.93.1-.73.39-1.22.71-1.5-2.5-.28-5.13-1.25-5.13-5.56 0-1.23.44-2.24 1.16-3.03-.12-.28-.5-1.43.11-2.98 0 0 .95-.3 3.1 1.16a10.8 10.8 0 0 1 5.64 0c2.15-1.46 3.1-1.16 3.1-1.16.61 1.55.23 2.7.11 2.98.72.79 1.16 1.8 1.16 3.03 0 4.32-2.63 5.28-5.14 5.56.4.35.76 1.03.76 2.08v3.1c0 .3.21.65.77.54A11.25 11.25 0 0 0 12 .75Z';

 // Curated entries with no snapshot remain visible; unknown is not zero.
export function visibleByPopularity(model, id, category, policy = {}, showAll = false) {
  const tool = model.tools.get(id);
  if (!tool || showAll || !Number.isFinite(policy.defaultMinStars)) return true;
  if (tool.custom?.length || policy.keep?.includes(id) || model.edges.some(e => e.category === category && (e.from === id || e.to === id))) return true;
  if (repositoryId(tool).startsWith('clang-engineer/')) return true;
  const stats = tool.repositoryMetrics;
  if (!stats) return true; // Unknown metadata is not evidence of low popularity.
  const isPlugin = (tool.hostsByCategory?.[category]?.length || 0) > 0 || tool.categoryTags?.[category]?.includes('plugins');
  const threshold = policy.categories?.[category] ?? (isPlugin ? policy.pluginMinStars ?? policy.defaultMinStars : policy.defaultMinStars);
  return stats.stars >= threshold;
}
