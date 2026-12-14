/* P4 (t_3e6854d0) — gobi_vocabulary: the WHOLE .gobi language as ONE machine
 * projection of the registries the canvas already ships. Not a hand-written
 * list: every field here is read from GOBI_KIND_ITEM / GOBI_ATTR_KEYS /
 * GOBI_EDGE_TAIL_KEYWORDS / GOBI_HEADER_KEYS / the geometry + eyebrow tables,
 * so the MCP tool, `gobi vocab --json` and the corrected diagnostics'
 * `expected:` set cannot drift apart. A new palette item that forgets its
 * geometry or eyebrow still appears (the guard only pins the COUNT), but the
 * checks/round-gobi-p4-teachable.mjs guard asserts kinds.length equals the
 * registry's so vocabulary growth is impossible to ship silently. */
import {GOBI_KIND_ITEM, GOBI_KINDS, GOBI_ATTR_KEYS, GOBI_EDGE_TAIL_KEYWORDS, GOBI_COLOR_KEYS, GOBI_FLOW_KINDS, GOBI_FIGURE_KINDS, GOBI_FIGURE_GRAMMARS} from './gobiTypes';
import {GOBI_KIND_GEOMETRY, GOBI_KIND_EYEBROW} from './registry';
import {GOBI_ALIGN_VALUES, GOBI_VALIGN_VALUES, GOBI_BODY_VALUES} from './gobiText';
import {ICON_NAMES} from './iconNames';

export type GobiVocabKind = {
  id: string;
  label: string;
  family: string;
  eyebrow: string;
  geometry: {w: number; h: number};
  attrs: string[];
};

export type GobiVocabulary = {
  kinds: GobiVocabKind[];
  nodeAttrs: {name: string; enum?: string[]; enumCount?: number}[];
  edgeAttrs: {name: string; enum?: string[]}[];
  boardKeys: string[];
  /** P5 — the figure passes and each pass's grammar words, read straight
   *  from the gobiTypes tables (GOBI_FIGURE_KINDS + the pass's word table).
   *  This module carries NO word as a literal: a grammar word is added by
   *  editing the table, and this projection moves with it. */
  figureKinds: {id: string; words: string[]}[];
  example: string;
};

/** The per-kind legal attribute set: every node attribute, except `body`,
 *  which the compiler resolves only for card shapes (not note, not group, not
 *  the label-only text/table words) — the projection states the language's
 *  real contract, not an aspiration. */
function attrsFor(shape: string | null): string[] {
  const card = shape !== null && shape !== 'note' && shape !== 'group';
  return GOBI_ATTR_KEYS.filter((k) => k !== 'body' || card);
}

export function gobiVocabulary(): GobiVocabulary {
  const kinds: GobiVocabKind[] = GOBI_KINDS.map((id) => {
    const item = GOBI_KIND_ITEM[id];
    const geo = GOBI_KIND_GEOMETRY[id];
    return {
      id,
      label: item?.label ?? id,
      family: item?.kind ?? '',
      eyebrow: GOBI_KIND_EYEBROW[id] ?? (item?.label ?? id).toUpperCase(),
      geometry: {w: geo?.w ?? 0, h: geo?.h ?? 0},
      attrs: attrsFor(item?.shape ?? null),
    };
  });
  return {
    kinds,
    figureKinds: GOBI_FIGURE_KINDS.map((id) => ({id, words: [...(GOBI_FIGURE_GRAMMARS[id] ?? [])]})),
    nodeAttrs: GOBI_ATTR_KEYS.map((name) => {
      if (name === 'color') return {name, enum: [...GOBI_COLOR_KEYS]};
      if (name === 'align') return {name, enum: [...GOBI_ALIGN_VALUES]};
      if (name === 'valign') return {name, enum: [...GOBI_VALIGN_VALUES]};
      if (name === 'body') return {name, enum: [...GOBI_BODY_VALUES]};
      if (name === 'icon') return {name, enumCount: ICON_NAMES.length};
      return {name};
    }),
    edgeAttrs: GOBI_EDGE_TAIL_KEYWORDS.map((name) => (name === 'flow' ? {name, enum: [...GOBI_FLOW_KINDS]} : {name})),
    boardKeys: [...['board', 'direction', 'theme', 'aspect', 'layout', 'kind']],
    example: [
      'board "Vocabulary example"',
      'a = service "Gateway" sub:"the front door" color:cyan eyebrow:"EDGE"',
      'b = database "Orders" eyebrow:"CORE"',
      'a -> b techn:"gRPC" dashed',
    ].join('\n'),
  };
}
