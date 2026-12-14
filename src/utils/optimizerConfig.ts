import { normalizeTargetName } from './targetInputs';
import type { ProbeConfig, ProbesConfig } from '../types';
import { expressionReferences, parseTemplate, walkProbes } from './probeBuilder';

export interface OptimizerConfig {
  cross_hybridization: {
    enabled: boolean;
    aligner: string;
    perc_identity: number;
    coverage: number;
    min_alignment_length: number;
    strategy: string;
    oligos?: string[];
    allowed_interactions: { parts: string[]; scope: 'unit' | 'pool' }[];
  };
  homogeneity: {
    enabled: boolean;
    number_desired?: number;
    properties: Record<string, number>;
    normalization: string;
    n_iterations: number;
    random_seed?: number | null;
    overrides: Record<string, number>;
  };
  isoform_coverage: { enabled: boolean; min_probes_per_isoform: number };
}

export interface OptimizerOptions {
  oligos: string[];
  parts: string[];
  properties: string[];
  targets: string[];
  selectorReason: string;
  isoformReason: string;
}

const homogeneityKeys = ['enabled', 'number_desired', 'properties', 'normalization', 'n_iterations', 'random_seed'];

function mapping(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

// Mirrors step_enabled: a populated section is active unless explicitly disabled.
function enabled(section: Record<string, unknown>) {
  return typeof section.enabled === 'boolean' ? section.enabled :
    Object.values(section).some(value => value != null && value !== '');
}

export function parseOptimizerConfig(postProcess?: unknown): OptimizerConfig {
  const post = mapping(postProcess);
  const cross = mapping(post.cross_hybridization);
  const hom = mapping(post.homogeneity);
  const iso = mapping(post.isoform_coverage);
  const overrides = Object.entries(hom).filter(([name]) => !homogeneityKeys.includes(name));
  const rules = cross.allowed_interactions ?? [];
  return {
    cross_hybridization: {
      enabled: enabled(cross),
      aligner: String(cross.aligner ?? 'blastn'),
      perc_identity: (cross.perc_identity ?? 80) as number,
      coverage: (cross.coverage ?? 0) as number,
      min_alignment_length: (cross.min_alignment_length ?? 10) as number,
      strategy: String(cross.strategy ?? 'remove_by_degree'),
      oligos: cross.oligos == null ? undefined : Array.isArray(cross.oligos) ? cross.oligos.map(String) : [],
      allowed_interactions: (Array.isArray(rules) ? rules : [rules]).map(item => {
        const rule = mapping(item);
        return {
          parts: Array.isArray(rule.parts) ? rule.parts.map(String) : ['', ''],
          scope: rule.scope as 'unit' | 'pool',
        };
      }),
    },
    homogeneity: {
      enabled: enabled(hom),
      number_desired: hom.number_desired as number | undefined,
      properties: mapping(hom.properties) as Record<string, number>,
      normalization: String(hom.normalization ?? 'minmax'),
      n_iterations: (hom.n_iterations ?? 1000) as number,
      random_seed: hom.random_seed as number | null | undefined,
      overrides: Object.fromEntries(overrides.map(([name, entry]) => [name, mapping(entry).number_desired as number])),
    },
    isoform_coverage: {
      enabled: enabled(iso),
      min_probes_per_isoform: (iso.min_probes_per_isoform ?? 1) as number,
    },
  };
}

export function serializeOptimizerConfig(config: OptimizerConfig): Record<string, unknown> {
  const { cross_hybridization: cross, homogeneity: hom, isoform_coverage: iso } = config;
  const result: Record<string, unknown> = {};
  if (cross.enabled) {
    const { oligos, allowed_interactions, ...settings } = cross;
    result.cross_hybridization = {
      ...settings,
      ...(oligos && { oligos }),
      ...(allowed_interactions.length && { allowed_interactions }),
    };
  }
  if (hom.enabled) {
    const { overrides, number_desired, random_seed, ...settings } = hom;
    result.homogeneity = {
      ...settings,
      ...(number_desired !== undefined && { number_desired }),
      ...(random_seed !== undefined && { random_seed }),
      ...Object.fromEntries(Object.entries(overrides).map(([name, count]) => [name, { number_desired: count }])),
    };
  }
  if (iso.enabled) result.isoform_coverage = { ...iso };
  return result;
}

// Use the same compiled names as the submitted method, including template aliases.
function numericColumns(method: Record<string, unknown>) {
  const columns = new Set<string>();
  const tmConditions: string[] = [];
  for (const [name, data] of Object.entries(mapping(method.attributes))) {
    const attr = mapping(data);
    const type = String(attr.type ?? '').toLowerCase();
    if (!type || type === 'blocks' || attr.enabled === false) continue;
    columns.add(type === 'mapped_sites' ? name + '_num' : name);
    if (type === 'annealing_temperature') {
      // The backend emits tm_diff only for comparable effective Tm conditions.
      const { na_mM = 50, mg_mM = 0, dntp_mM = 0.6, probe_nM = 50, formamide_pct = 0 } =
        { ...mapping(method.hybridization), ...mapping(attr.hybridization) };
      tmConditions.push(JSON.stringify([attr.tm_method ?? 'primer3', na_mM, mg_mM, dntp_mM, probe_nM, formamide_pct]));
    }
  }
  if (tmConditions.length > 1 && new Set(tmConditions).size === 1) columns.add('tm_diff');
  return columns;
}

export function getOptimizerOptions(
  method: unknown, targetList: { target: string; sequence?: string }[], species: string, avoidOtp: boolean,
): OptimizerOptions {
  const protocol = mapping(method);
  const region = mapping(mapping(protocol.extracts).target_region);
  const layoutParts = mapping(mapping(region.layout).parts);
  const probes = mapping(protocol.probes) as ProbesConfig;
  const names = Object.keys(probes);
  const parts: string[] = [];
  let numbered = false;
  walkProbes(probes, node => {
    if (node.expr && expressionReferences(node.expr).includes('probe_index')) numbered = true;
  });

  // Follow rendered placeholders only. An unused definition has no resolvable coordinates.
  function visit(node: ProbeConfig, path: string): boolean {
    if (node.expr) return /\brc\s*\(\s*(?:target_region|target_parts\s*\[\s*['"][^'"]+['"]\s*\])\s*\)/.test(node.expr);
    const fields = new Set(parseTemplate(node.template || '').map(segment => segment.name));
    let binding = false;
    for (const [key, part] of Object.entries(node.parts ?? {})) {
      if (!fields.has(key)) continue;
      const child = path + '.' + key;
      parts.push(child);
      if (visit(part, child)) binding = true;
    }
    return binding;
  }
  const binding = names.map(name => visit(probes[name], name));
  const selected = targetList.filter(item => item.target.trim());
  const targets = new Set<string>();
  for (const { target } of selected) {
    try {
      const name = normalizeTargetName(target);
      if (!homogeneityKeys.includes(name)) targets.add(name);
    } catch {
      // Partial identifiers are not selectable while editing.
    }
  }
  const directOnly = selected.length > 0 && selected.every(item => item.sequence?.trim());
  const rna = ['exon', 'CDS', 'mRNA', 'UTR'].includes(String(region.source));
  const columns = numericColumns(protocol);
  if (rna || directOnly) {
    for (const key of ['start', 'end', 'n_trans']) columns.add(key);
    if (rna && !directOnly) columns.add('target_start').add('target_end');
  }
  for (const key of Object.keys(layoutParts)) {
    for (const field of ['length', 'start', 'end']) columns.add('target_parts.' + key + '.' + field);
  }
  if (avoidOtp && region.source === 'genome') columns.add('on_target').add('off_target').add('target_ratio');

  const noProbes = !names.length ? 'Select a probe structure first.' : '';
  const selectorReason = noProbes || (numbered ? 'Selection is unavailable for probes that depend on probe_index.' : '');
  let isoformReason = noProbes;
  if (!rna && !noProbes) isoformReason = 'Coverage requires an RNA design.';
  else if (!species) isoformReason = 'Select a reference genome with FASTA and GTF files.';
  else if (!selected.length || directOnly) isoformReason = 'Add a reference gene target for transcript coverage.';
  else if (binding.includes(false)) isoformReason = 'Each oligo needs a reverse-complement binding region or layout part.';
  return {
    oligos: [...names, ...parts], parts, properties: [...columns],
    targets: [...targets],
    selectorReason, isoformReason,
  };
}

export function validateOptimizerConfig(config: OptimizerConfig, options: OptimizerOptions, equalSpacing: boolean): string[] {
  const { cross_hybridization: cross, homogeneity: hom, isoform_coverage: iso } = config;
  const errors: string[] = [];
  const integer = (value: number, min = 1) => Number.isSafeInteger(value) && value >= min;
  if ((cross.enabled || hom.enabled) && options.selectorReason) errors.push(options.selectorReason);
  if (cross.enabled) {
    if (cross.aligner !== 'blastn') errors.push('Cross-hybridization requires blastn.');
    if (![cross.perc_identity, cross.coverage].every(n => Number.isFinite(n) && n >= 0 && n <= 100))
      errors.push('Identity and alignment coverage must be between 0 and 100%.');
    if (!integer(cross.min_alignment_length, 4)) errors.push('Minimum alignment length must be an integer of at least 4 bp.');
    if (!['remove_by_degree', 'remove_by_larger_region'].includes(cross.strategy)) errors.push('Select a removal strategy.');
    if (cross.oligos && (!cross.oligos.length || cross.oligos.some(name => !options.oligos.includes(name))))
      errors.push('Select available oligos or reset to all probes.');
    if (cross.allowed_interactions.some(rule => !['unit', 'pool'].includes(rule.scope) ||
        rule.parts.length !== 2 || rule.parts.some(name => !options.parts.includes(name))))
      errors.push('Each allowed interaction needs two available parts and a scope.');
  }
  if (hom.enabled) {
    if (equalSpacing) errors.push('Choose either Property Homogeneity or Equal Spacing.');
    if (hom.number_desired !== undefined && !integer(hom.number_desired)) errors.push('Desired probes per target must be a positive integer.');
    const weights = Object.values(hom.properties);
    if (!weights.length) errors.push('Choose an optimization property.');
    else if (weights.some(n => !Number.isFinite(n) || n < 0) || !weights.some(n => n > 0))
      errors.push('Weights must be nonnegative with at least one positive weight.');
    for (const name of Object.keys(hom.properties)) {
      if (!options.properties.includes(name)) errors.push('Unavailable optimization property: ' + name);
    }
    if (!['minmax', 'zscore', 'none'].includes(hom.normalization)) errors.push('Select a normalization method.');
    if (!integer(hom.n_iterations, 0)) errors.push('Iterations must be a nonnegative integer.');
    if (hom.random_seed != null && !integer(hom.random_seed, 0)) errors.push('Random seed must be a nonnegative integer.');
    for (const [name, count] of Object.entries(hom.overrides)) {
      if (!options.targets.includes(name)) errors.push('Unavailable target override: ' + name);
      else if (!integer(count)) errors.push('Desired probes for ' + name + ' must be a positive integer.');
    }
  }
  if (iso.enabled) {
    if (options.isoformReason) errors.push(options.isoformReason);
    if (!integer(iso.min_probes_per_isoform)) errors.push('Minimum probes per isoform must be a positive integer.');
  }
  return errors;
}
