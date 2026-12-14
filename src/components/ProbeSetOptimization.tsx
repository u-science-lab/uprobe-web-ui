import { ReactNode, useState } from 'react';
import {
  Accordion, AccordionDetails, AccordionSummary, Autocomplete, Box, Button,
  Collapse, IconButton, MenuItem, Stack, SvgIcon, Switch, TextField, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import TuneIcon from '@mui/icons-material/Tune';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import type { OptimizerConfig, OptimizerOptions } from '../utils/optimizerConfig';

interface Props {
  value: OptimizerConfig;
  options: OptimizerOptions;
  onChange: (next: OptimizerConfig) => void;
  onExpand: () => void;
  errors: string[];
}

interface ModuleProps {
  icon: ReactNode;
  title: string;
  description: string;
  enabled: boolean;
  reason: string;
  toggle: (enabled: boolean) => void;
  children: ReactNode;
}

function Module({ icon, title, description, enabled, reason, toggle, children }: ModuleProps) {
  // Keep the off action available if an upstream edit invalidates an enabled module.
  const disabled = !!reason && !enabled;
  return <Box>
    <Stack direction="row" alignItems="center" spacing={1.5} sx={{ py: 1 }}>
      <Box display="flex" color={enabled ? 'primary.main' : 'text.secondary'}>{icon}</Box>
      <Box sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
        <Typography variant="subtitle2" color={disabled ? 'text.disabled' : 'text.primary'}>{title}</Typography>
        <Typography variant="caption" color="text.secondary">{description}</Typography>
      </Box>
      <Tooltip title={reason}>
        <span tabIndex={disabled ? 0 : undefined}>
          <Switch checked={enabled} disabled={disabled} inputProps={{ 'aria-label': title }}
            onChange={(_, checked) => toggle(checked)} />
        </span>
      </Tooltip>
    </Stack>
    {enabled && <Stack spacing={1} sx={{ ml: { sm: 4 }, pt: 1, pb: 1.5 }}>{children}</Stack>}
  </Box>;
}

function Advanced({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <Box>
    <Button aria-expanded={open} onClick={() => setOpen(!open)}
      endIcon={<ExpandMoreIcon sx={{ transform: open ? 'rotate(180deg)' : undefined }} />}>
      Advanced options
    </Button>
    <Collapse in={open} unmountOnExit>
      <Stack spacing={2} sx={{ pt: 1.5 }}>{children}</Stack>
    </Collapse>
  </Box>;
}

const fields = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 215px), 1fr))', gap: 2 };

function numberField(label: string, value: number | undefined | null, update: (n: number) => void,
  min = 1, step: number | 'any' = 1, max?: number, placeholder?: string) {
  return <TextField fullWidth type="number" label={label} value={Number.isFinite(value) ? value : ''}
    placeholder={placeholder} InputLabelProps={{ shrink: true }} inputProps={{ min, max, step }}
    onChange={event => update(event.target.value === '' ? NaN : Number(event.target.value))} />;
}

function choice(label: string, value: string, options: string[], update: (name: string) => void) {
  const stale = !!value && !options.includes(value);
  return <TextField select label={label} value={value} error={stale} onChange={event => update(event.target.value)}>
    {stale && <MenuItem disabled value={value}>{value} (unavailable)</MenuItem>}
    {options.map(name => <MenuItem key={name} value={name}>{name}</MenuItem>)}
  </TextField>;
}

function remove(label: string, onClick: () => void) {
  return <IconButton size="small" aria-label={label} onClick={onClick}><DeleteOutlineIcon fontSize="small" /></IconButton>;
}

export default function ProbeSetOptimization({ value, options, onChange, onExpand, errors }: Props) {
  const { cross_hybridization: cross, homogeneity: hom, isoform_coverage: iso } = value;
  const count = [cross, hom, iso].filter(module => module.enabled).length;
  const updateCross = (patch: Partial<typeof cross>) => onChange({ ...value, cross_hybridization: { ...cross, ...patch } });
  const updateHom = (patch: Partial<typeof hom>) => onChange({ ...value, homogeneity: { ...hom, ...patch } });
  const updateIso = (patch: Partial<typeof iso>) => onChange({ ...value, isoform_coverage: { ...iso, ...patch } });
  const rules = cross.allowed_interactions;
  const properties = Object.keys(hom.properties);
  const unused = options.properties.filter(name => !properties.includes(name));
  const propertySelect = (current = '') => choice('Optimization property', current,
    options.properties.filter(name => name === current || unused.includes(name)), name => {
      const entries = Object.entries(hom.properties);
      if (current) entries[properties.indexOf(current)] = [name, hom.properties[current]];
      else entries.push([name, 1]);
      updateHom({ properties: Object.fromEntries(entries) });
    });

  return <Accordion onChange={(_, expanded) => { if (expanded) onExpand(); }}>
    <AccordionSummary expandIcon={<ExpandMoreIcon />}>
      <Stack direction="row" alignItems="center" flexWrap="wrap" columnGap={2} sx={{ width: '100%', mr: 1 }}>
        <Typography variant="subtitle1" fontWeight={600}>Probe Set Optimization</Typography>
        <Typography variant="body2" color={errors.length ? 'error' : 'text.secondary'} title={errors[0]}>
          {count ? `${count} module${count === 1 ? '' : 's'} enabled` : 'Optional · No modules enabled'}
        </Typography>
      </Stack>
    </AccordionSummary>
    <AccordionDetails sx={{ pt: 0 }}>
      <Module title="Cross-hybridization" description="Reduce unintended interactions between probes."
        icon={<SvgIcon fontSize="small"><path d="M3 7h18M3 17h18M6 7v3m4-3v3m4-3v3m4-3v3M6 14v3m4-3v3m4-3v3m4-3v3"
          fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></SvgIcon>}
        enabled={cross.enabled} reason={options.selectorReason} toggle={enabled => updateCross({ enabled })}>
        <Box sx={fields}>
          {numberField('Minimum identity (%)', cross.perc_identity, perc_identity => updateCross({ perc_identity }), 0, 'any', 100)}
          {numberField('Minimum alignment length (bp)', cross.min_alignment_length, min_alignment_length => updateCross({ min_alignment_length }), 4)}
        </Box>
        <Advanced>
          <Box sx={fields}>
            {numberField('Alignment coverage (%)', cross.coverage, coverage => updateCross({ coverage }), 0, 'any', 100)}
            <TextField select label="Removal strategy" value={cross.strategy} onChange={e => updateCross({ strategy: e.target.value })}>
              <MenuItem value="remove_by_degree">By degree</MenuItem>
              <MenuItem value="remove_by_larger_region">By larger region</MenuItem>
            </TextField>
          </Box>
          <Autocomplete multiple filterSelectedOptions options={options.oligos} value={cross.oligos ?? []}
            onChange={(_, names) => updateCross({ oligos: names.length ? names : undefined })}
            renderInput={params => <TextField {...params} label="Oligos" InputLabelProps={{ ...params.InputLabelProps, shrink: true }}
              placeholder={cross.oligos?.length ? undefined : 'All probes'} />} />
          <Typography variant="subtitle2">Allowed interactions</Typography>
          {rules.map((rule, i) => {
            const edit = (patch: Partial<typeof rule>) => updateCross({
              allowed_interactions: rules.map((item, j) => i === j ? { ...item, ...patch } : item),
            });
            return <Stack key={i} direction="row" spacing={1} alignItems="center">
              <Box sx={{ ...fields, flex: 1, minWidth: 0 }}>
                {[0, 1].map(index => <Box key={index} sx={{ '& .MuiTextField-root': { width: '100%' }, minWidth: 0 }}>
                  {choice(`Part ${index + 1}`, rule.parts[index] ?? '', options.parts, name => {
                    const parts = [...rule.parts];
                    parts[index] = name;
                    edit({ parts });
                  })}
                </Box>)}
                {choice('Scope', rule.scope, ['unit', 'pool'], scope => edit({ scope: scope as typeof rule.scope }))}
              </Box>
              {remove('Remove interaction', () => updateCross({ allowed_interactions: rules.filter((_, j) => j !== i) }))}
            </Stack>;
          })}
          <Button sx={{ alignSelf: 'flex-start' }} startIcon={<AddIcon />} disabled={!options.parts.length}
            onClick={() => updateCross({ allowed_interactions: [...rules, { parts: ['', ''], scope: 'unit' }] })}>
            Add interaction
          </Button>
        </Advanced>
      </Module>
      <Module title="Property Homogeneity" description="Select probes with consistent properties."
        icon={<TuneIcon fontSize="small" />} enabled={hom.enabled}
        reason={options.selectorReason || (!options.properties.length ? 'Enable a numeric attribute first.' : '')}
        toggle={enabled => updateHom({ enabled, properties: enabled && !properties.length ? { [unused[0]]: 1 } : hom.properties })}>
        <Box sx={fields}>
          {numberField('Desired probes per target', hom.number_desired, n => updateHom({ number_desired: Number.isNaN(n) ? undefined : n }), 1, 1, undefined, 'Keep all')}
          {propertySelect(properties[0])}
        </Box>
        <Advanced>
          <Typography variant="subtitle2">Properties and weights</Typography>
          {properties.map((name, i) => <Stack key={name} direction="row" alignItems="center" spacing={1}>
            <Box sx={{ ...fields, flex: 1, minWidth: 0 }}>
              {i === 0 ? <Typography variant="body2" alignSelf="center" sx={{ overflowWrap: 'anywhere' }}>{name}</Typography> : propertySelect(name)}
              {numberField('Weight', hom.properties[name], weight => updateHom({ properties: { ...hom.properties, [name]: weight } }), 0, 'any')}
            </Box>
            {properties.length > 1 && remove('Remove property', () => {
              const next = { ...hom.properties };
              delete next[name];
              updateHom({ properties: next });
            })}
          </Stack>)}
          <Button sx={{ alignSelf: 'flex-start' }} startIcon={<AddIcon />} disabled={!unused.length}
            onClick={() => updateHom({ properties: { ...hom.properties, [unused[0]]: 1 } })}>Add property</Button>
          <Box sx={fields}>
            {choice('Normalization', hom.normalization, ['minmax', 'zscore', 'none'], normalization => updateHom({ normalization }))}
            {numberField('Number of iterations', hom.n_iterations, n_iterations => updateHom({ n_iterations }), 0)}
            {numberField('Random seed', hom.random_seed, n => updateHom({ random_seed: Number.isNaN(n) ? undefined : n }), 0, 1, undefined, 'Automatic')}
          </Box>
          <Autocomplete options={options.targets.filter(name => !Object.prototype.hasOwnProperty.call(hom.overrides, name))} value={null}
            key={Object.keys(hom.overrides).length}
            onChange={(_, target) => target && updateHom({ overrides: { ...hom.overrides, [target]: hom.number_desired ?? NaN } })}
            renderInput={params => <TextField {...params} label="Per-target overrides" placeholder="Choose a target" />} />
          {Object.entries(hom.overrides).map(([target, count]) => <Stack key={target} direction="row" alignItems="center" spacing={1}>
            <Typography variant="body2" sx={{ flex: 1, overflowWrap: 'anywhere' }}>{target}</Typography>
            <Box sx={{ width: '50%' }}>
              {numberField('Desired probes', count, n => updateHom({ overrides: { ...hom.overrides, [target]: n } }))}
            </Box>
            {remove('Remove target override', () => {
              const next = { ...hom.overrides };
              delete next[target];
              updateHom({ overrides: next });
            })}
          </Stack>)}
        </Advanced>
      </Module>
      <Module title="Isoform Coverage" description="Evaluate transcript coverage of the final probe set."
        icon={<FactCheckOutlinedIcon fontSize="small" />} enabled={iso.enabled} reason={options.isoformReason}
        toggle={enabled => updateIso({ enabled })}>
        <Box sx={{ maxWidth: 340 }}>
          {numberField('Minimum probes per isoform', iso.min_probes_per_isoform, min_probes_per_isoform => updateIso({ min_probes_per_isoform }))}
        </Box>
      </Module>
      {errors.length > 0 && <Box role="alert" sx={{ overflowWrap: 'anywhere' }}>
        {errors.map((error, index) => <Typography key={index} variant="body2" color="error">{error}</Typography>)}
      </Box>}
    </AccordionDetails>
  </Accordion>;
}
