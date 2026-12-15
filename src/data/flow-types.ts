// Types consumed by the static flow views. See labs/guide/flow/SPEC.md.
type Translation = [string, string];
type Values = Record<string, number | string>;

export interface FlowRun {
  id: string;
  label: Translation;
  config: Record<string, unknown>;
  requests: {
    id: string;
    events: { t: number; type: string; at: string; data?: Values }[];
  }[];
  samples: { t: number; nodes?: Record<string, Values>; edges?: Record<string, Values>; series?: Values }[];
}

export interface FlowData {
  schema: 1;
  topology: { nodes: { id: string; label: Translation }[] };
  vocab: Record<string, { text: Translation }>;
  runs: FlowRun[];
}
