import {
  EntityCorrelation,
  EntityGraphEdge,
  EntityGraphNode,
  EntityRelationshipGraph,
  LinkStrength,
  NexusRecord,
  RecordStatus,
} from '../types/nexus';

export function computeEntityCorrelations(records: NexusRecord[]): EntityCorrelation[] {
  const byEntity = new Map<string, NexusRecord[]>();

  for (const rec of records) {
    const key = rec.entity_name.trim() || 'Unassigned';
    const list = byEntity.get(key) ?? [];
    list.push(rec);
    byEntity.set(key, list);
  }

  const correlations: EntityCorrelation[] = [];

  for (const [entityName, group] of byEntity.entries()) {
    const sources = Array.from(new Set(group.map((r) => r.source)));
    const statuses = Array.from(new Set(group.map((r) => r.status))) as RecordStatus[];
    const hasFlagged = statuses.includes('flagged');
    const hasValidated = statuses.includes('validated') || statuses.includes('normalized');
    const hasConflict = (hasFlagged && hasValidated) || (hasFlagged && sources.length > 1);
    const latestIngestedAt =
      group
        .map((r) => r.ingested_at)
        .sort()
        .reverse()[0] ?? '';

    correlations.push({
      entityName,
      recordCount: group.length,
      sources,
      statuses,
      hasConflict,
      latestIngestedAt,
      recordIds: group.map((r) => r.record_id),
    });
  }

  return correlations.sort((a, b) => {
    if (a.hasConflict !== b.hasConflict) return a.hasConflict ? -1 : 1;
    if (b.sources.length !== a.sources.length) return b.sources.length - a.sources.length;
    return b.recordCount - a.recordCount;
  });
}

function classifyStrength(weight: number): LinkStrength {
  if (weight >= 3) return 'strong';
  if (weight >= 2) return 'medium';
  return 'weak';
}

export function buildEntityRelationshipGraph(records: NexusRecord[]): EntityRelationshipGraph {
  const nodesMap = new Map<string, EntityGraphNode>();
  const edges: EntityGraphEdge[] = [];

  const entityMap = new Map<string, NexusRecord[]>();
  const sourceMap = new Map<string, NexusRecord[]>();
  const categoryMap = new Map<string, NexusRecord[]>();

  for (const rec of records) {
    const entKey = `ent:${rec.entity_name.trim() || 'Unassigned'}`;
    const srcKey = `src:${rec.source.trim()}`;

    const entList = entityMap.get(entKey) ?? [];
    entList.push(rec);
    entityMap.set(entKey, entList);

    const srcList = sourceMap.get(srcKey) ?? [];
    srcList.push(rec);
    sourceMap.set(srcKey, srcList);

    const catKey = rec.category.trim().toLowerCase();
    const catList = categoryMap.get(catKey) ?? [];
    catList.push(rec);
    categoryMap.set(catKey, catList);
  }

  for (const [id, group] of entityMap.entries()) {
    nodesMap.set(id, {
      id,
      label: group[0].entity_name,
      kind: 'entity',
      recordCount: group.length,
      hasConflict: group.some((r) => r.status === 'flagged'),
    });
  }

  for (const [id, group] of sourceMap.entries()) {
    nodesMap.set(id, {
      id,
      label: group[0].source,
      kind: 'source',
      recordCount: group.length,
      hasConflict: group.some((r) => r.status === 'flagged'),
    });
  }

  // 1. Entity <-> Source links (corroboration or conflict)
  for (const [entId, entRecords] of entityMap.entries()) {
    const bySource = new Map<string, NexusRecord[]>();
    for (const r of entRecords) {
      const sId = `src:${r.source.trim()}`;
      const list = bySource.get(sId) ?? [];
      list.push(r);
      bySource.set(sId, list);
    }

    for (const [srcId, group] of bySource.entries()) {
      const hasConflict = group.some((r) => r.status === 'flagged');
      const weight = group.length + (bySource.size > 1 ? 1 : 0);
      edges.push({
        id: `${entId}__${srcId}`,
        sourceId: srcId,
        targetId: entId,
        relationshipType: hasConflict
          ? 'conflict_alert'
          : bySource.size > 1
            ? 'multi_source_corroboration'
            : 'temporal_sequence',
        strength: classifyStrength(weight),
        weight,
        evidenceRecordIds: group.map((g) => g.record_id),
      });
    }
  }

  // 2. Entity <-> Entity links via shared category when both share multiple records
  for (const [, group] of categoryMap.entries()) {
    const uniqueEntities = Array.from(new Set(group.map((g) => `ent:${g.entity_name.trim() || 'Unassigned'}`)));
    if (uniqueEntities.length < 2) continue;
    for (let i = 0; i < Math.min(uniqueEntities.length - 1, 4); i += 1) {
      const a = uniqueEntities[i];
      const b = uniqueEntities[i + 1];
      const sharedIds = group
        .filter((g) => `ent:${g.entity_name.trim() || 'Unassigned'}` === a || `ent:${g.entity_name.trim() || 'Unassigned'}` === b)
        .map((g) => g.record_id);
      edges.push({
        id: `${a}__${b}`,
        sourceId: a,
        targetId: b,
        relationshipType: 'shared_category',
        strength: classifyStrength(sharedIds.length >= 4 ? 3 : sharedIds.length >= 2 ? 2 : 1),
        weight: Math.min(sharedIds.length, 5),
        evidenceRecordIds: sharedIds.slice(0, 8),
      });
    }
  }

  return {
    nodes: Array.from(nodesMap.values()).slice(0, 18),
    edges: edges.slice(0, 32),
  };
}
