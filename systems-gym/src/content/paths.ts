import type { PathId, StudyPath } from "../lib/types";

export const STUDY_PATHS: StudyPath[] = [
  {
    id: "core-systems-path",
    title: "Core Systems Path",
    pagePaths: [
      "software-engineering/foundations.md",
      "hardware/foundations.md",
      "linux/foundations.md",
      "networking/foundations.md",
      "distributed-systems/foundations.md",
    ],
  },
  {
    id: "site-reliability-engineering",
    title: "Site Reliability Engineering",
    pagePaths: [
      "sre/foundations.md",
      "sre/incident-management.md",
      "sre/production-readiness.md",
      "observability/slo-and-error-budgets.md",
    ],
  },
  {
    id: "ai-infrastructure-engineering",
    title: "AI Infrastructure Engineering",
    pagePaths: [
      "ml-systems/foundations.md",
      "ml-systems/inference-serving.md",
      "compute-platforms/gpu-clusters.md",
      "hardware/gpu-architecture.md",
    ],
  },
  {
    id: "hpc-systems-engineering",
    title: "HPC Systems Engineering",
    pagePaths: [
      "compute-platforms/foundations.md",
      "compute-platforms/slurm.md",
      "compute-platforms/hpc-storage.md",
      "networking/rdma-and-hpc-fabric.md",
    ],
  },
];

export const DEFAULT_PATH_ID: PathId = "core-systems-path";

export function getStudyPath(pathId: PathId): StudyPath {
  return (
    STUDY_PATHS.find((path) => path.id === pathId) ?? STUDY_PATHS[0]
  );
}
