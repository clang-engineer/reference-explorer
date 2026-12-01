import { safeUrl } from './catalog.js';
// Hosts supply metadata keyed by the catalog's stable tool ID.
export function attachToolMetadata(model, records) {
  for (const [id, tool] of model.tools) {
    const raw = records instanceof Map ? records.get(id) : Object.hasOwn(records || {}, id) ? records[id] : null;
    if (!raw || !Number.isFinite(raw.value) || raw.value < 0) continue;
    tool.displayMetadata = {
      value: raw.value, label: String(raw.label || 'Popularity'), source: String(raw.source || ''),
      url: safeUrl(raw.url), iconUrl: safeUrl(raw.iconUrl), date: String(raw.date || ''),
      dateLabel: String(raw.dateLabel || 'Updated'), detail: Array.isArray(raw.detail) ? raw.detail.map(row => ({label:String(row.label || ''),value:String(row.value ?? '')})) : [],
      preserve: raw.preserve === true,
    };
  }
  return model;
}
export function compactNumber(value) {
  if (value < 1000) return String(value);
  return (value / (value >= 1000000 ? 1000000 : 1000)).toFixed(1).replace(/\.0$/, '') + (value >= 1000000 ? 'm' : 'k');
}
export function dateLabel(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) ? value.slice(0, 10) : '';
}

export function visibleByPopularity(model, id, category, policy = {}, showAll = false) {
  const tool = model.tools.get(id);
  if (!tool || showAll || !Number.isFinite(policy.defaultMin)) return true;
  if (tool.custom?.length || policy.keep?.includes(id) || model.edges.some(e => e.category === category && (e.from === id || e.to === id))) return true;
  const stats = tool.displayMetadata;
  if (!stats || stats.preserve) return true;
  const isPlugin = (tool.hostsByCategory?.[category]?.length || 0) > 0 || tool.categoryTags?.[category]?.includes('plugins');
  return stats.value >= (policy.categories?.[category] ?? (isPlugin ? policy.pluginMin ?? policy.defaultMin : policy.defaultMin));
}
