import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import yaml from 'js-yaml';

const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('vite'))('esbuild');
const bundle = await build({
  stdin: {
    contents: `export { restoreTemplate, exportAttribute } from './src/utils/probeConfig';
               export { compileProtocol, normalizeProbes, renameProbe, validateProbes } from './src/utils/probeBuilder';`,
    resolveDir: process.cwd(),
  },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { restoreTemplate, exportAttribute, compileProtocol, normalizeProbes, renameProbe, validateProbes } =
  await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
const fixture={extracts:{target_region:{source:'exon',length:40,overlap:0}},probes:{pad:{template:'{part1}',parts:{part1:{expr:'target_region',attributes:{kmer_count:{enabled:true,kmer_len:21,aligner:'Jellyfish'}}}}}},attributes:{a:{target:'target_region',type:'fold_score'},b:{target:'pad.part1',type:'annealing_temperature'},c:{target:'pad.part1',type:'annealing_temperature'}},post_process:{filters:{a:{condition:'a <= 0'},b:{condition:'b > 36 & b <= 44'},ends:{type:'sequence_pattern',target:'pad',exclude_patterns:['(?P<base>[ACGT])(?P=base){3,}']},composite:{condition:'a < 1 | b > 40'}},sorts:{is_ascending:['a'],is_descending:['b']}}};
const before=JSON.stringify(fixture);const result=restoreTemplate(fixture);
assert.equal(JSON.stringify(fixture),before,'hydration must not mutate the template');
assert.equal(result.targetConfig.attributes.foldScore.max,0);
assert.equal(result.probes.pad.parts.part1.attributes.tm.minInclusive,false);
assert.equal(result.probes.pad.parts.part1.attributes.c.originalName,'c','multiple attributes of same type retained');
assert.equal(result.probes.pad.parts.part1.attributes.kmer_count.kmer_len,21);
assert.equal(result.sortDefaults[0].field,'a');assert.equal(result.sortDefaults[1].order,'desc');
assert.equal(result.extraFilters.ends.exclude_patterns[0],fixture.post_process.filters.ends.exclude_patterns[0]);
assert.equal(result.extraFilters.composite.condition,fixture.post_process.filters.composite.condition);
assert.throws(()=>restoreTemplate({...fixture,attributes:{bad:{target:'missing.part',type:'fold_score'}}}),/missing sequence/);
const target = { source: 'exon', length: 40, step: 1 };
const validate = probes => validateProbes(probes, target, { count: 0, barcodes: {} });
const probe = expr => ({ template: '{part1}', parts: { part1: { expr } } });
const linked = { one: probe('target_region'), two: probe('one') };
assert.doesNotThrow(() => validate(linked));
// Names are now map keys, so test duplicates at the point of rename.
assert.throws(() => renameProbe(linked, ['two'], 'one'), /unique/);
assert.throws(() => validate({ one: probe('two'), two: probe('one') }), /cycle/);
assert.throws(() => validate({ one: probe('missing') }), /exist/);
console.log('PASS: template hydration, duplicate attributes, filters, sorting, Python regex preservation and probe dependency validation');

assert.equal(exportAttribute({kmer_len:21,aligner:'Jellyfish'},'kmer_count','pad.part1').kmer_len,21);
assert.equal(exportAttribute({kmer_len:21,aligner:'Jellyfish'},'kmerCount','pad.part1').type,'kmer_count');
assert.equal(exportAttribute({originalType:'fold_score'},'custom_score','probe12').target,'probe12');
assert.equal(exportAttribute({min_mapq:0,aligner:'Bowtie2'},'mapped_genes','target_region').min_mapq,0);
const probes = normalizeProbes({ probes: [{
  id: 'one', name: 'pad', isComplete: true,
  parts: [{ source: 'barcode', label: 'barcode: BC1', sequence: 'ACGT' }, { source: 'fixed', sequence: 'AT' }],
  attributes: { fold_score: { enabled: true, max: 10 } },
}] }, {});
const serialize = barcode => {
  const protocol = compileProtocol({}, probes,
    { ...target, sequence: '', attributes: { tm: { enabled: true, min: 36, max: 44 } } },
    { count: 1, barcodes: { BC1: barcode } }, { name: 'Roundtrip' });
  return yaml.dump(protocol, { noRefs: true, lineWidth: -1 });
};
const serialized = serialize({ length: 4 });
const decoded=yaml.load(serialized);const hydrated=restoreTemplate(decoded);
assert.equal(decoded.barcodes.barcodes.BC1.length,4);
assert.equal(hydrated.probes.pad.parts.part1.expr,"encoding[target]['BC1']");
assert.equal(hydrated.probes.pad.attributes.fold_score.max,10);
assert.equal(hydrated.targetConfig.attributes.tm.min,36);
assert.equal(hydrated.targetConfig.attributes.tm.max,44);
assert.equal(decoded.post_process.filters.pad_fold_score.condition, 'pad_fold_score <= 10');
assert.equal(decoded.post_process.filters.target_annealing_temperature.condition,
  'target_annealing_temperature >= 36 & target_annealing_temperature <= 44');
const serializedAgain = serialize({});
assert.equal(yaml.load(serializedAgain).barcodes.barcodes.BC1.length,undefined);
console.log('PASS: actual custom-template YAML serializer and workflow hydration');
