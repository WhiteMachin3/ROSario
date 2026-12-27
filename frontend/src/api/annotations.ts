import { api } from "./client";

export type AnnotationStatus =
  | "new" | "verified" | "false_positive" | "accepted_risk" | "in_remediation" | "fixed";

export interface Annotation {
  finding_hash: string;
  status: AnnotationStatus;
  note: string;
}

export const annotationsApi = {
  patch: (findingHash: string, body: { status?: AnnotationStatus; note?: string }, signal?: AbortSignal) =>
    api.patch<Annotation>(`/api/v1/annotations/${findingHash}`, body, { signal }).then((r) => r.data),
};
