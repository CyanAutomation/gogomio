import { execFileSync } from 'node:child_process';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const count = value => Number.isSafeInteger(value) && value >= 0;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const rows = value => Array.isArray(value) && value.every(record);
const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string');
const sha = /^[0-9a-f]{40}$/;
const supportedVersions = new Set(['3.59.1', '4.0.1']);
const v4ComplexityRules = new Set([
  'high-cyclomatic-complexity', 'high-cognitive-complexity', 'high-crap-score', 'long-file',
]);
const v4StylingRules = new Set([
  'css-token-drift', 'css-duplicate-block', 'css-selector-complexity', 'css-dead-surface', 'css-broken-reference',
]);
const v3ArchitectureRules = new Set([
  'circular_dependencies', 're_export_cycles', 'package_cycles', 'boundary_violations',
  'boundary_coverage_violations', 'boundary_call_violations', 'policy_violations',
]);

function matchesHead(value, head) {
  return typeof value === 'string' && /^[0-9a-f]{7,40}$/.test(value) && head.startsWith(value);
}

function diagnostics(value) {
  return Array.isArray(value) && value.every(item => record(item)
    && typeof item.kind === 'string'
    && (item.path === undefined || typeof item.path === 'string')
    && (item.message === undefined || typeof item.message === 'string')
    && (item.degrades_analysis === undefined || typeof item.degrades_analysis === 'boolean'));
}

function hasV3DeadCode(section) {
  return record(section) && section.schema_version === 13 && count(section.total_issues)
    && record(section.summary) && diagnostics(section.workspace_diagnostics);
}

function hasV3Complexity(section) {
  return record(section) && section.schema_version === 14 && rows(section.findings)
    && record(section.summary) && record(section.vital_signs);
}

function hasV3Duplication(section) {
  return record(section) && section.schema_version === 10 && rows(section.clone_groups)
    && record(section.stats);
}

function hasV3Sections(report) {
  return hasV3DeadCode(report.dead_code) && hasV3Complexity(report.complexity)
    && hasV3Duplication(report.duplication);
}

function hasV4Section(section) {
  const findings = v4Findings(section?.findings);
  return record(section) && section.schema_version === 1 && findings
    && record(section.summary) && count(section.summary.total_findings)
    && section.summary.total_findings === section.findings.length;
}

function v4Findings(value) {
  return Array.isArray(value) && value.every(finding => record(finding)
    && typeof finding.rule === 'string'
    && (finding.details === undefined || record(finding.details))
    && (finding.location === undefined || record(finding.location)));
}

function hasV4TypeAware(value) {
  return record(value) && typeof value.enabled === 'boolean'
    && (value.version === null || typeof value.version === 'string');
}

function hasV4Health(health, stylingMode) {
  if (!hasV4Section(health) || !strings(health.sections)) return false;
  const coreSections = health.sections.includes('complexity') && health.sections.includes('vital-signs');
  const hasCss = health.sections.includes('css');
  return coreSections && (stylingMode === 'enabled' ? hasCss : !hasCss);
}

function hasV4Sections(report, stylingMode) {
  const summary = report.summary;
  return [
    hasV4Section(report.dead_code), hasV4Health(report.health, stylingMode),
    hasV4Section(report.duplication), hasV4Section(report.architecture),
    record(summary), count(summary?.total_findings), record(summary?.by_rule),
    hasV4TypeAware(report.type_aware),
    report.diff_risk === undefined || (record(report.diff_risk) && v4Findings(report.diff_risk.findings)),
    diagnostics(report.workspace_diagnostics), report.base_snapshot_skipped !== true,
    report.skipped === undefined || (Array.isArray(report.skipped) && report.skipped.length === 0),
  ].every(Boolean);
}

function hasV3Version(report) {
  return report.version === '3.59.1' && report.schema_version === 15
    && report.protocol_version === undefined && hasV3Sections(report);
}

function hasV4Version(report, stylingMode) {
  return report.version === '4.0.1' && report.protocol_version === 1 && report.schema_version === 1
    && hasV4Sections(report, stylingMode) && count(report.exit_code) && report.exit_code <= 1;
}

function hasExpectedVersion(report, version, stylingMode) {
  if (version === '3.59.1') return hasV3Version(report);
  return version === '4.0.1' && hasV4Version(report, stylingMode);
}

function isAudit(report, base, head, version, stylingMode) {
  if (!record(report) || !supportedVersions.has(version)) return false;
  return [
    report.kind === 'audit', report.command === 'audit',
    hasExpectedVersion(report, version, stylingMode),
    ['pass', 'warn', 'fail'].includes(report.verdict),
    count(report.changed_files_count),
    report.base_ref === base, matchesHead(report.head_sha, head),
    record(report.attribution) && report.attribution.gate === 'new-only',
  ].every(Boolean);
}

function hasValidAttribution(attribution, version, stylingMode) {
  if (!record(attribution)) return false;
  const coreCounts = ['dead_code', 'complexity', 'duplication'].every(key =>
    ['introduced', 'inherited'].every(suffix => count(attribution[key + '_' + suffix])));
  if (!coreCounts || version === '3.59.1') return coreCounts;
  const v4Counts = ['invalid_suppression_marker', 'invalid_threshold_override'].every(key =>
    ['introduced', 'inherited'].every(suffix => count(attribution[key + '_' + suffix])));
  const stylingCounts = stylingMode === 'disabled'
    || ['introduced', 'inherited'].every(suffix => count(attribution['styling_' + suffix]));
  return v4Counts && stylingCounts && count(attribution.duplication_demoted)
    && count(attribution.diff_risk_introduced);
}

function isGateOutcome(outcome) {
  return record(outcome) && ['pass', 'warn', 'fail', 'skipped'].includes(outcome.status)
    && typeof outcome.enforced === 'boolean';
}

function hasConsistentGates(report, status, version) {
  const gates = report.gate_outcomes;
  if (!record(gates) || !Object.values(gates).every(isGateOutcome)) return false;
  const verdictGate = gates['audit-verdict'];
  const additionalFailure = Object.entries(gates).some(([key, outcome]) =>
    key !== 'audit-verdict' && ['fail', 'skipped'].includes(outcome.status) && outcome.enforced);
  return [
    status === (report.verdict === 'fail' ? 1 : 0),
    version !== '4.0.1' || report.exit_code === status,
    verdictGate?.status === report.verdict, verdictGate?.enforced === true, !additionalFailure,
  ].every(Boolean);
}

export function hasDegradedAnalysis(report, version) {
  const items = version === '4.0.1'
    ? report.workspace_diagnostics
    : report.dead_code?.workspace_diagnostics;
  return Array.isArray(items) && items.some(item => item.degrades_analysis === true);
}

export function classifyAudit(report, status, base, head, expectedVersion = '3.59.1', stylingMode = 'enabled') {
  const error = reason => ({ label: 'Audit execution error', reason, exit: 2 });
  if (status !== 0 && status !== 1) return error('Fallow exited with status ' + (Number.isSafeInteger(status) ? status : 'unknown') + '.');
  if (!sha.test(base) || !sha.test(head)) return error('Invalid comparison SHA.');
  if (!['enabled', 'disabled'].includes(stylingMode)
    || !isAudit(report, base, head, expectedVersion, stylingMode)) {
    return error('Invalid or incomplete changed-code audit JSON or unexpected Fallow version.');
  }
  if (!hasValidAttribution(report.attribution, expectedVersion, stylingMode)) return error('Missing or invalid finding attribution.');
  if (hasDegradedAnalysis(report, expectedVersion)) return error('Fallow reported degraded analysis; the audit is unverified.');
  if (!hasConsistentGates(report, status, expectedVersion)) return error('Fallow exit status or analysis gates disagree with the audit verdict.');
  return {
    label: { pass: 'Clean', warn: 'Warnings', fail: 'Introduced findings' }[report.verdict],
    reason: { pass: 'No counted findings in the audited scope.', warn: 'Advisory warnings require review.', fail: 'Introduced findings require review (advisory, not a merge gate).' }[report.verdict],
    exit: 0,
    report,
  };
}

const list = value => Array.isArray(value) ? value : [];
const maxExamples = 10;
const maxArtifactFindings = 200;
const attributionCounts = [
  'dead_code_introduced', 'dead_code_inherited', 'architecture_introduced', 'architecture_inherited',
  'complexity_introduced', 'complexity_inherited', 'complexity_worsened',
  'duplication_introduced', 'duplication_inherited', 'duplication_demoted',
  'styling_introduced', 'styling_inherited', 'diff_risk_introduced',
  'invalid_suppression_marker_introduced', 'invalid_suppression_marker_inherited',
  'invalid_threshold_override_introduced', 'invalid_threshold_override_inherited',
];

function displayIdentifier(value) {
  if (typeof value !== 'string' || !value) return 'unknown';
  return value.slice(0, 160).replace(/[^A-Za-z0-9_./ -]/gu,
    character => '\\u{' + character.codePointAt(0).toString(16) + '}');
}

function location(file, line) {
  return { path: displayIdentifier(file), line: count(line) ? line : null };
}

function formatLocation(item) {
  return '`' + item.path + (item.line === null ? '' : ':' + item.line) + '`';
}

function* v3ComplexityIdentities(report) {
  for (const finding of list(report.complexity?.findings)) {
    if (finding?.introduced === true || finding?.attribution === 'worsened') {
      yield {
        kind: 'complexity',
        attribution: finding.attribution === 'worsened' ? 'worsened' : 'introduced',
        name: displayIdentifier(finding.name),
        ...location(finding.path, finding.line),
      };
    }
  }
}

function v4FindingDetails(finding) {
  return record(finding?.details) ? finding.details : {};
}

function v4FindingLocation(finding, details) {
  const loc = record(finding?.location) ? finding.location : {};
  return location(details.path ?? loc.path, details.line ?? loc.line);
}

function isV4Introduced(finding, details) {
  return details.introduced === true || finding?.introduced === true;
}

function v4ComplexityIdentity(finding) {
  if (!v4ComplexityRules.has(finding?.rule)) return null;
  const details = v4FindingDetails(finding);
  if (!isV4Introduced(finding, details) && details.attribution !== 'worsened') return null;
  return {
    kind: 'complexity',
    attribution: details.attribution === 'worsened' ? 'worsened' : 'introduced',
    name: displayIdentifier(details.name ?? finding.name),
    ...v4FindingLocation(finding, details),
  };
}

function v4StylingIdentity(finding) {
  if (!v4StylingRules.has(finding?.rule)) return null;
  const details = v4FindingDetails(finding);
  if (!isV4Introduced(finding, details)) return null;
  return {
    kind: 'styling', attribution: 'introduced', rule: displayIdentifier(finding.rule),
    ...v4FindingLocation(finding, details),
  };
}

function* v4ComplexityIdentities(report) {
  for (const finding of list(report.health?.findings)) {
    const identity = v4ComplexityIdentity(finding);
    if (identity) yield identity;
  }
}

function* v4StylingIdentities(report) {
  for (const finding of list(report.health?.findings)) {
    const identity = v4StylingIdentity(finding);
    if (identity) yield identity;
  }
}

function* v3DuplicationIdentities(report) {
  for (const group of list(report.duplication?.clone_groups)) {
    if (group?.introduced !== true) continue;
    const instances = list(group.instances).filter(instance => typeof instance?.file === 'string').slice(0, 2);
    if (instances.length) {
      yield { kind: 'duplication', attribution: 'introduced', locations: instances.map(instance =>
        location(instance.file, instance.start_line)) };
    }
  }
}

function v4DuplicationIdentity(finding) {
  const details = v4FindingDetails(finding);
  if (!isV4Introduced(finding, details)) return null;
  const instances = list(details.instances ?? finding.instances)
    .filter(instance => typeof (instance?.file ?? instance?.path) === 'string').slice(0, 2);
  if (!instances.length) return null;
  return { kind: 'duplication', attribution: 'introduced', locations: instances.map(instance =>
    location(instance.file ?? instance.path, instance.start_line ?? instance.line)) };
}

function* v4DuplicationIdentities(report) {
  for (const finding of list(report.duplication?.findings)) {
    const identity = v4DuplicationIdentity(finding);
    if (identity) yield identity;
  }
}

function v3DeadCodeIdentity(rule, issue) {
  const file = issue?.path ?? issue?.file;
  if (issue?.introduced !== true || typeof file !== 'string') return null;
  return {
    kind: v3ArchitectureRules.has(rule) ? 'architecture' : 'dead_code',
    attribution: 'introduced', rule: displayIdentifier(rule), ...location(file, issue.line),
  };
}

function* v3DeadCodeIdentities(report) {
  const sections = record(report.dead_code) ? Object.entries(report.dead_code) : [];
  for (const [rule, issues] of sections) {
    for (const issue of list(issues)) {
      const identity = v3DeadCodeIdentity(rule, issue);
      if (identity) yield identity;
    }
  }
}

function v4SectionIdentity(finding, kind) {
  const details = v4FindingDetails(finding);
  if (!isV4Introduced(finding, details)) return null;
  return {
    kind, attribution: 'introduced',
    rule: displayIdentifier(finding.rule ?? finding.kind),
    ...v4FindingLocation(finding, details),
  };
}

function* v4SectionIdentities(section, kind) {
  for (const finding of list(section?.findings)) {
    const identity = v4SectionIdentity(finding, kind);
    if (identity) yield identity;
  }
}

function* v4DiffRiskIdentities(report) {
  for (const finding of list(report.diff_risk?.findings)) {
    if (finding.introduced !== true) continue;
    yield {
      kind: 'diff_risk', attribution: 'introduced',
      rule: displayIdentifier(finding.rule), ...location(finding.path, finding.line),
    };
  }
}

function* findingIdentities(report) {
  if (report.protocol_version === 1) {
    yield* v4ComplexityIdentities(report);
    yield* v4StylingIdentities(report);
    yield* v4DuplicationIdentities(report);
    yield* v4SectionIdentities(report.dead_code, 'dead_code');
    yield* v4SectionIdentities(report.architecture, 'architecture');
    yield* v4DiffRiskIdentities(report);
  } else {
    yield* v3ComplexityIdentities(report);
    yield* v3DuplicationIdentities(report);
    yield* v3DeadCodeIdentities(report);
  }
}

function formatFinding(finding) {
  switch (finding.kind) {
    case 'complexity':
      return (finding.attribution === 'worsened' ? 'Worsened' : 'Introduced')
        + ' complexity: ' + formatLocation(finding) + ' — `' + finding.name + '`';
    case 'duplication':
      return 'Introduced duplication: ' + finding.locations.map(formatLocation).join(' and ');
    case 'architecture':
      return 'Introduced architecture (' + finding.rule + '): ' + formatLocation(finding);
    case 'styling':
      return 'Introduced styling (' + finding.rule + '): ' + formatLocation(finding);
    case 'diff_risk':
      return 'Introduced diff risk (' + finding.rule + '): ' + formatLocation(finding);
    case 'dead_code':
      return 'Introduced dead code (' + finding.rule + '): ' + formatLocation(finding);
  }
}

export function artifactReport(result, base, head) {
  const { report } = result;
  if (!report) throw new Error('Cannot retain an invalid audit.');
  const findings = [];
  let truncated = false;
  for (const finding of findingIdentities(report)) {
    if (findings.length === maxArtifactFindings) {
      truncated = true;
      break;
    }
    findings.push(finding);
  }
  return {
    kind: 'fallow-ci-audit-summary', schema_version: 1,
    source_protocol_version: report.protocol_version ?? null,
    source_schema_version: report.schema_version,
    fallow_version: typeof report.version === 'string' && /^\d+\.\d+\.\d+$/.test(report.version) ? report.version : null,
    verdict: report.verdict, base_ref: base, head_sha: head,
    changed_files_count: report.changed_files_count,
    attribution: Object.fromEntries(attributionCounts.filter(key => count(report.attribution[key]))
      .map(key => [key, report.attribution[key]])),
    findings, findings_truncated: truncated,
  };
}

export function summarize(result) {
  const lines = ['## Fallow: ' + result.label, '', result.reason];
  if (result.report) {
    const { attribution, changed_files_count } = result.report;
    lines.push('', 'Changed files: ' + changed_files_count, '',
      '| Analysis | Introduced | Inherited |', '| --- | ---: | ---: |');
    for (const [key, label] of [
      ['dead_code', 'Dead code'], ['architecture', 'Architecture'],
      ['complexity', 'Complexity'], ['duplication', 'Duplication'], ['styling', 'Styling'],
    ]) {
      const measured = suffix => count(attribution[key + '_' + suffix]) ? attribution[key + '_' + suffix] : 'Not reported';
      lines.push('| ' + label + ' | ' + measured('introduced') + ' | ' + measured('inherited') + ' |');
    }
    if (count(attribution.complexity_worsened)) lines.push('', 'Worsened complexity: ' + attribution.complexity_worsened);
    if (count(attribution.diff_risk_introduced)) lines.push('', 'Introduced diff risks: ' + attribution.diff_risk_introduced);
    const examples = [];
    for (const finding of findingIdentities(result.report)) {
      if (examples.length === maxExamples) break;
      examples.push('- ' + formatFinding(finding));
    }
    if (examples.length) lines.push('', 'Examples of introduced or worsened findings (up to 10):', '', ...examples);
    lines.push('', 'See the audit log for all findings and the seven-day validated artifact for bounded finding identities; inherited debt remains advisory.');
  }
  return lines.join('\n') + '\n';
}

function hasUniqueHead(prefix, expected) {
  try {
    const matches = execFileSync('git', ['rev-parse', '--disambiguate=' + prefix],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return matches === expected;
  } catch {
    return false;
  }
}

function logSummary(summary) {
  console.log(summary);
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  try {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  } catch {
    console.log('::warning::Could not write Fallow job summary; verdict preserved in the audit log.');
  }
}

function logProtected(value) {
  const token = randomUUID();
  console.log('::stop-commands::' + token);
  try {
    console.log(value);
  } finally {
    console.log('::' + token + '::');
  }
}

function validatedResult(file, status, base, head, expectedVersion, stylingMode) {
  let report;
  try { report = JSON.parse(readFileSync(file, 'utf8')); } catch { /* classify incomplete output */ }
  const result = classifyAudit(report, /^\d+$/.test(status ?? '') ? Number(status) : 2,
    base, head, expectedVersion, stylingMode);
  if (result.report && !hasUniqueHead(result.report.head_sha, head)) {
    return { label: 'Audit execution error', reason: 'Reported head SHA does not uniquely resolve to the expected commit.', exit: 2 };
  }
  return result;
}

function retainArtifact(result, artifact, base, head) {
  if (!result.report || !artifact) return result;
  try {
    writeFileSync(artifact, JSON.stringify(artifactReport(result, base, head), null, 2) + '\n', {
      mode: 0o600, flag: 'wx',
    });
    return result;
  } catch {
    return { label: 'Audit execution error', reason: 'Cannot retain validated audit report.', exit: 2 };
  }
}

function logDiagnostics(file) {
  if (!file) return true;
  try {
    const value = readFileSync(file, 'utf8');
    if (value) logProtected(value);
    return true;
  } catch {
    return false;
  }
}

function main() {
  const [
    file = '', status = '', base = '', head = '', artifact = '', diagnosticsFile = '',
    expectedVersion = '4.0.1', stylingMode = 'enabled',
  ] = process.argv.slice(2);
  const result = logDiagnostics(diagnosticsFile)
    ? retainArtifact(validatedResult(file, status, base, head, expectedVersion, stylingMode), artifact, base, head)
    : { label: 'Audit execution error', reason: 'Cannot read audit diagnostics.', exit: 2 };
  logSummary(summarize(result));
  if (result.report) logProtected(JSON.stringify(result.report, null, 2));
  if (result.exit) console.log('::error::' + result.reason);
  else if (result.label !== 'Clean') console.log('::warning::Fallow ' + result.label + '. Review the audit report.');
  process.exitCode = result.exit;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
