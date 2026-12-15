import type { GalleryReference, RenpySourceReport } from "./renpy-report";

export type GalleryFilter = "all" | GalleryReference["kind"];
export type GalleryMechanism = "all" | NonNullable<GalleryReference["mechanism"]>;
export type GalleryOrigin = "all" | "source" | "compiled" | "both";
export type GalleryGroup = {
  key: string;
  fileStem: string;
  kind: GalleryReference["kind"];
  mechanism: GalleryReference["mechanism"];
  summary: string;
  source: GalleryReference[];
  compiled: GalleryReference[];
};

// Group retained evidence, not scenes. Do not equate scripts in different
// directories or archives, discard line numbers, or claim byte equivalence.
export function groupGalleryFindings(refs: readonly GalleryReference[]): GalleryGroup[] {
  const groups = new Map<string, GalleryGroup>();
  for (const ref of refs) {
    const fileStem = ref.file.replace(/\.rpyc?$/i, "").replace(/\\/g, "/");
    const summary = ref.summary ?? ref.kind;
    const key = JSON.stringify([fileStem, ref.kind, ref.mechanism ?? null, summary]);
    let group = groups.get(key);
    if (!group) {
      group = {key, fileStem, kind: ref.kind, mechanism: ref.mechanism, summary, source: [], compiled: []};
      groups.set(key, group);
    }
    (ref.line === 0 ? group.compiled : group.source).push(ref);
  }
  return [...groups.values()];
}

export function filterGalleryGroups(groups: readonly GalleryGroup[], search: string, kind: GalleryFilter, mechanism: GalleryMechanism, origin: GalleryOrigin) {
  const term = search.trim().toLowerCase();
  return groups.filter(g =>
    (kind === "all" || g.kind === kind) &&
    (mechanism === "all" || g.mechanism === mechanism) &&
    (origin === "all" ||
      (origin === "source" && g.source.length > 0) ||
      (origin === "compiled" && g.compiled.length > 0) ||
      (origin === "both" && g.source.length > 0 && g.compiled.length > 0)) &&
    (!term || [g.fileStem, g.kind, g.mechanism ?? "", g.summary, ...g.source.map(r => r.file), ...g.compiled.map(r => r.file)].some(v => v.toLowerCase().includes(term)))
  );
}

export function describeScanCoverage(report: Pick<RenpySourceReport,"partial"|"resultsLimited"|"traceLimited"|"sources"|"compiled"|"compiledRead"|"archives"|"archivesRead"|"compatibility">) {
  const incomplete = report.partial ||
    report.compiledRead < report.compiled ||
    report.archivesRead < report.archives ||
    (report.compatibility !== undefined && report.sources < report.compatibility.sourceFilesFound);
  return {
    coverage: incomplete ? "Partial file coverage" : "All discovered scripts and archive indexes inspected",
    results: report.resultsLimited ? "Retained findings capped; some references are not listed." : "Finding retention limit not reached.",
    trace: report.traceLimited ? "Cross-file tracing incomplete; some menu links may not have been inspected." : "Cross-file trace limit not reached.",
  };
}
