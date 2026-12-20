import fs from 'fs';
import path from 'path';

export interface QualityGateCheckArtifact {
  id: 'typecheck' | 'boundaries' | 'tests' | 'build';
  label: string;
  command: string;
  passed: boolean;
  exitCode: number;
  durationMs: number;
  summary: string;
}

export interface QualityGateArtifact {
  schemaVersion: 1;
  passed: boolean;
  generatedAt: string;
  commitSha: string;
  nodeVersion: string;
  strictTsEnabled: boolean;
  totalDurationMs: number;
  checks: QualityGateCheckArtifact[];
}

export interface QualityGateReadResult {
  available: boolean;
  artifactPath: string;
  artifact: QualityGateArtifact | null;
}

export function getQualityGateArtifactPath(): string {
  const custom = process.env.RESTAVO_QUALITY_ARTIFACT_PATH?.trim();
  if (custom) return path.resolve(custom);
  return path.resolve(process.cwd(), 'data', 'quality-gate-artifact.json');
}

export function readQualityGateArtifact(): QualityGateReadResult {
  const artifactPath = getQualityGateArtifactPath();
  if (!fs.existsSync(artifactPath)) {
    return { available: false, artifactPath, artifact: null };
  }
  try {
    const raw = fs.readFileSync(artifactPath, 'utf8');
    const parsed = JSON.parse(raw) as QualityGateArtifact;
    if (
      !parsed ||
      parsed.schemaVersion !== 1 ||
      typeof parsed.passed !== 'boolean' ||
      !Array.isArray(parsed.checks)
    ) {
      return { available: false, artifactPath, artifact: null };
    }
    return { available: true, artifactPath, artifact: parsed };
  } catch {
    return { available: false, artifactPath, artifact: null };
  }
}
